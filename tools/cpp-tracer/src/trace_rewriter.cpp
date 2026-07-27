#include <algorithm>
#include <cctype>
#include <fstream>
#include <memory>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

#include "clang/AST/ASTContext.h"
#include "clang/AST/Decl.h"
#include "clang/AST/DeclCXX.h"
#include "clang/AST/Expr.h"
#include "clang/AST/ExprCXX.h"
#include "clang/AST/ParentMapContext.h"
#include "clang/AST/RecursiveASTVisitor.h"
#include "clang/AST/Stmt.h"
#include "clang/Basic/SourceLocation.h"
#include "clang/Basic/SourceManager.h"
#include "clang/Frontend/CompilerInstance.h"
#include "clang/Frontend/FrontendAction.h"
#include "clang/Lex/Lexer.h"
#include "clang/Rewrite/Core/Rewriter.h"
#include "clang/Tooling/CommonOptionsParser.h"
#include "clang/Tooling/Tooling.h"

#include "llvm/ADT/StringRef.h"
#include "llvm/Support/CommandLine.h"
#include "llvm/Support/Error.h"
#include "llvm/Support/FileSystem.h"
#include "llvm/Support/raw_ostream.h"

namespace {

using namespace clang;
using namespace clang::tooling;

llvm::cl::OptionCategory ToolCategory("trace-rewriter options");
llvm::cl::opt<std::string> OutputPath(
    "o",
    llvm::cl::desc("Path for traced C++ output"),
    llvm::cl::value_desc("path"),
    llvm::cl::init("-"),
    llvm::cl::cat(ToolCategory));
llvm::cl::opt<std::string> RuntimeHeader(
    "trace-runtime-header",
    llvm::cl::desc("Header injected into traced C++ output"),
    llvm::cl::value_desc("header"),
    llvm::cl::init("trace_runtime.hpp"),
    llvm::cl::cat(ToolCategory));

struct TextReplacement {
    unsigned begin = 0;
    unsigned end = 0;
    unsigned priority = 0;
    std::string text;
};

std::string jsonStringLiteral(llvm::StringRef value) {
    std::string out = "\"";
    for (char ch : value) {
        switch (ch) {
            case '\\': out += "\\\\"; break;
            case '"': out += "\\\""; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (static_cast<unsigned char>(ch) < 0x20) {
                    const char* hex = "0123456789abcdef";
                    out += "\\u00";
                    out += hex[(ch >> 4) & 0xf];
                    out += hex[ch & 0xf];
                } else {
                    out += ch;
                }
        }
    }
    out += "\"";
    return out;
}

std::string trim(std::string value) {
    auto first = std::find_if_not(value.begin(), value.end(), [](unsigned char ch) {
        return std::isspace(ch) != 0;
    });
    auto last = std::find_if_not(value.rbegin(), value.rend(), [](unsigned char ch) {
        return std::isspace(ch) != 0;
    }).base();
    if (first >= last) {
        return "";
    }
    return std::string(first, last);
}

bool isIdentifierChar(char ch) {
    return ch == '_' || std::isalnum(static_cast<unsigned char>(ch)) != 0;
}

std::string lastIdentifier(std::string text) {
    text = trim(std::move(text));
    while (!text.empty() && text.back() == '>') {
        const size_t open = text.rfind('<');
        if (open == std::string::npos) {
            break;
        }
        text.erase(open);
        text = trim(text);
    }

    size_t end = text.size();
    while (end > 0 && !isIdentifierChar(text[end - 1])) {
        --end;
    }
    size_t begin = end;
    while (begin > 0 && isIdentifierChar(text[begin - 1])) {
        --begin;
    }
    if (begin == end) {
        return text;
    }
    return text.substr(begin, end - begin);
}

bool isTraceRuntimeName(const std::string& name) {
    return name.rfind("__trace", 0) == 0 || name.rfind("__Trace", 0) == 0;
}

bool belongsToMainFile(SourceLocation location, const SourceManager& sourceManager) {
    if (location.isInvalid()) {
        return false;
    }
    location = sourceManager.getExpansionLoc(location);
    return location.isValid() && sourceManager.isWrittenInMainFile(location);
}

bool isRewriteableMainFileRange(SourceRange range, const SourceManager& sourceManager) {
    if (range.getBegin().isInvalid() || range.getEnd().isInvalid()) {
        return false;
    }
    if (range.getBegin().isMacroID() || range.getEnd().isMacroID()) {
        return false;
    }
    return belongsToMainFile(range.getBegin(), sourceManager) &&
           belongsToMainFile(range.getEnd(), sourceManager);
}

bool isLambdaCallOperator(const FunctionDecl* declaration) {
    const auto* method = dyn_cast_or_null<CXXMethodDecl>(declaration);
    return method != nullptr &&
           method->getOverloadedOperator() == OO_Call &&
           method->getParent() != nullptr &&
           method->getParent()->isLambda();
}

bool isSpecialMethod(const FunctionDecl* declaration) {
    return isa<CXXConstructorDecl>(declaration) ||
           isa<CXXDestructorDecl>(declaration) ||
           isa<CXXConversionDecl>(declaration);
}

SourceLocation tokenEnd(SourceLocation location, const SourceManager& sourceManager, const LangOptions& langOptions) {
    return Lexer::getLocForEndOfToken(location, 0, sourceManager, langOptions);
}

std::optional<unsigned> fileOffset(SourceLocation location, const SourceManager& sourceManager) {
    if (location.isInvalid() || location.isMacroID()) {
        return std::nullopt;
    }
    return sourceManager.getFileOffset(location);
}

class TraceASTRewriter final : public RecursiveASTVisitor<TraceASTRewriter> {
public:
    explicit TraceASTRewriter(ASTContext& context)
        : context_(context),
          sourceManager_(context.getSourceManager()),
          langOptions_(context.getLangOpts()) {}

    bool VisitVarDecl(VarDecl* declaration) {
        if (declaration == nullptr ||
            !belongsToMainFile(declaration->getLocation(), sourceManager_) ||
            declaration->getName().empty() ||
            declaration->getInit() == nullptr) {
            return true;
        }

        const Expr* initializer = declaration->getInit()->IgnoreImplicit();
        if (isa<LambdaExpr>(initializer)) {
            callableNames_.insert(declaration->getNameAsString());
        }
        return true;
    }

    bool VisitParmVarDecl(ParmVarDecl* declaration) {
        if (declaration == nullptr ||
            declaration->getName().empty() ||
            !belongsToMainFile(declaration->getLocation(), sourceManager_)) {
            return true;
        }

        const std::string type = declaration->getOriginalType().getAsString();
        if (type.find("auto") != std::string::npos) {
            callableNames_.insert(declaration->getNameAsString());
        }
        return true;
    }

    bool VisitFunctionDecl(FunctionDecl* declaration) {
        if (!shouldInstrumentFunction(declaration) ||
            isLambdaCallOperator(declaration)) {
            return true;
        }

        instrumentScope(
            cast<CompoundStmt>(declaration->getBody()),
            functionDisplayName(declaration),
            declaration->parameters());
        return true;
    }

    bool VisitLambdaExpr(LambdaExpr* expression) {
        if (expression == nullptr ||
            expression->getBody() == nullptr ||
            !isRewriteableMainFileRange(expression->getBody()->getSourceRange(), sourceManager_)) {
            return true;
        }

        const FunctionDecl* callOperator = expression->getCallOperator();
        if (callOperator == nullptr) {
            return true;
        }

        instrumentScope(
            cast<CompoundStmt>(expression->getBody()),
            lambdaDisplayName(expression),
            callOperator->parameters());
        return true;
    }

    bool VisitReturnStmt(ReturnStmt* statement) {
        if (statement == nullptr ||
            !belongsToMainFile(statement->getReturnLoc(), sourceManager_) ||
            statement->getReturnLoc().isMacroID()) {
            return true;
        }

        const std::optional<unsigned> returnOffset =
            fileOffset(statement->getReturnLoc(), sourceManager_);
        if (!returnOffset.has_value()) {
            return true;
        }

        const std::optional<unsigned> semicolonOffset =
            findSemicolonAfter(statement->getEndLoc());
        if (!semicolonOffset.has_value()) {
            return true;
        }

        const Expr* value = statement->getRetValue();
        if (value == nullptr) {
            TextReplacement replacement;
            replacement.begin = *returnOffset;
            replacement.end = *semicolonOffset + 1;
            replacement.priority = 100;
            replacement.text = "__trace.returnVoid(__trace_scope); return;";
            textReplacements_.push_back(std::move(replacement));
            return true;
        }

        const std::string expressionText = sourceText(value->getSourceRange());
        SourceLocation afterReturn =
            tokenEnd(statement->getReturnLoc(), sourceManager_, langOptions_);

        const std::optional<unsigned> afterReturnOffset =
            fileOffset(afterReturn, sourceManager_);
        if (!afterReturnOffset.has_value()) {
            return true;
        }

        insertions_.push_back({
            *afterReturnOffset,
            " __trace.returnValue(__trace_scope, " +
                jsonStringLiteral(trim(expressionText)) +
                ", ("});
        insertions_.push_back({*semicolonOffset, "))"});

        return true;
    }

    bool VisitCallExpr(CallExpr* expression) {
        if (expression == nullptr ||
            !isRewriteableMainFileRange(expression->getSourceRange(), sourceManager_) ||
            !isTraceableCall(expression)) {
            return true;
        }

        addCallReplacement(expression);
        return true;
    }

    bool VisitCXXOperatorCallExpr(CXXOperatorCallExpr* expression) {
        if (expression == nullptr ||
            expression->getOperator() != OO_LessLess ||
            expression->getNumArgs() < 2 ||
            !isRewriteableMainFileRange(expression->getSourceRange(), sourceManager_)) {
            return true;
        }

        const Expr* lhs = expression->getArg(0);
        const Expr* rhs = expression->getArg(1);
        if (lhs == nullptr || rhs == nullptr || !isOutputStream(lhs) || isStreamManipulator(rhs)) {
            return true;
        }

        addPrintReplacement(rhs);
        return true;
    }

    void apply(Rewriter& rewriter) {
        insertRuntimeInclude(rewriter);

        std::vector<TextReplacement> replacements = filteredExpressionReplacements();
        std::sort(replacements.begin(), replacements.end(), [](const auto& lhs, const auto& rhs) {
            if (lhs.begin != rhs.begin) {
                return lhs.begin > rhs.begin;
            }
            return lhs.end < rhs.end;
        });

        for (const TextReplacement& replacement : replacements) {
            SourceLocation begin = sourceManager_.getLocForStartOfFile(sourceManager_.getMainFileID())
                .getLocWithOffset(replacement.begin);
            SourceLocation end = sourceManager_.getLocForStartOfFile(sourceManager_.getMainFileID())
                .getLocWithOffset(replacement.end);
            rewriter.ReplaceText(CharSourceRange::getCharRange(begin, end), replacement.text);
        }

        std::sort(insertions_.begin(), insertions_.end(), [](const auto& lhs, const auto& rhs) {
            return lhs.first > rhs.first;
        });
        for (const auto& [offset, text] : insertions_) {
            SourceLocation location =
                sourceManager_.getLocForStartOfFile(sourceManager_.getMainFileID())
                    .getLocWithOffset(offset);
            rewriter.InsertText(location, text, true, true);
        }
    }

private:
    ASTContext& context_;
    SourceManager& sourceManager_;
    const LangOptions& langOptions_;
    std::set<std::string> callableNames_;
    std::vector<std::pair<unsigned, std::string>> insertions_;
    std::vector<TextReplacement> textReplacements_;

    bool shouldInstrumentFunction(const FunctionDecl* declaration) const {
        return declaration != nullptr &&
               declaration->hasBody() &&
               !declaration->isImplicit() &&
               !isSpecialMethod(declaration) &&
               !isTraceRuntimeName(declaration->getNameAsString()) &&
               declaration->getBody() != nullptr &&
               isa<CompoundStmt>(declaration->getBody()) &&
               isRewriteableMainFileRange(declaration->getBody()->getSourceRange(), sourceManager_);
    }

    std::string sourceText(SourceRange range) const {
        if (!isRewriteableMainFileRange(range, sourceManager_)) {
            return "";
        }
        return Lexer::getSourceText(
                   CharSourceRange::getTokenRange(range),
                   sourceManager_,
                   langOptions_)
            .str();
    }

    std::optional<std::pair<unsigned, unsigned>> charOffsets(SourceRange range) const {
        if (!isRewriteableMainFileRange(range, sourceManager_)) {
            return std::nullopt;
        }

        SourceLocation end = tokenEnd(range.getEnd(), sourceManager_, langOptions_);
        const std::optional<unsigned> beginOffset =
            fileOffset(range.getBegin(), sourceManager_);
        const std::optional<unsigned> endOffset =
            fileOffset(end, sourceManager_);
        if (!beginOffset.has_value() || !endOffset.has_value() || *beginOffset >= *endOffset) {
            return std::nullopt;
        }
        return std::make_pair(*beginOffset, *endOffset);
    }

    std::optional<unsigned> findSemicolonAfter(SourceLocation location) const {
        SourceLocation afterToken = tokenEnd(location, sourceManager_, langOptions_);
        const std::optional<unsigned> startOffset =
            fileOffset(afterToken, sourceManager_);
        if (!startOffset.has_value()) {
            return std::nullopt;
        }

        bool invalid = false;
        llvm::StringRef buffer =
            sourceManager_.getBufferData(sourceManager_.getMainFileID(), &invalid);
        if (invalid) {
            return std::nullopt;
        }

        for (unsigned offset = *startOffset; offset < buffer.size(); ++offset) {
            if (buffer[offset] == ';') {
                return offset;
            }
        }
        return std::nullopt;
    }

    void instrumentScope(
        const CompoundStmt* body,
        const std::string& functionName,
        llvm::ArrayRef<ParmVarDecl*> parameters) {
        const std::optional<unsigned> openOffset =
            fileOffset(body->getLBracLoc(), sourceManager_);
        if (!openOffset.has_value()) {
            return;
        }

        std::string indent = bodyIndent(body);
        std::string text = "\n" + indent +
            "auto __trace_scope = __trace.functionEnter(" +
            jsonStringLiteral(functionName) +
            ");";

        for (const ParmVarDecl* parameter : parameters) {
            if (parameter == nullptr || parameter->getName().empty()) {
                continue;
            }
            text += "\n" + indent +
                "__trace.parameter(__trace_scope, " +
                jsonStringLiteral(parameter->getName()) +
                ", " +
                parameter->getNameAsString() +
                ");";
        }
        text += "\n";
        insertions_.push_back({*openOffset + 1, text});
    }

    std::string bodyIndent(const CompoundStmt* body) const {
        if (body->body_empty()) {
            return "    ";
        }

        const Stmt* first = *body->body_begin();
        const PresumedLoc location =
            sourceManager_.getPresumedLoc(first->getBeginLoc());
        if (!location.isValid() || location.getColumn() == 0) {
            return "    ";
        }
        return std::string(location.getColumn() - 1, ' ');
    }

    std::string functionDisplayName(const FunctionDecl* declaration) const {
        const auto* method = dyn_cast<CXXMethodDecl>(declaration);
        if (method != nullptr &&
            method->getParent() != nullptr &&
            !method->getParent()->isLambda()) {
            return method->getNameAsString();
        }
        return declaration->getNameAsString();
    }

    std::string lambdaDisplayName(const LambdaExpr* expression) const {
        DynTypedNodeList parents = context_.getParents(*expression);
        for (const DynTypedNode& parent : parents) {
            if (const auto* var = parent.get<VarDecl>()) {
                if (!var->getName().empty()) {
                    return var->getNameAsString();
                }
            }
        }

        const PresumedLoc location =
            sourceManager_.getPresumedLoc(expression->getBeginLoc());
        if (!location.isValid()) {
            return "lambda";
        }
        return "lambda@" + std::to_string(location.getLine()) +
            ":" + std::to_string(location.getColumn());
    }

    bool declarationBelongsToMainFile(const Decl* declaration) const {
        return declaration != nullptr &&
               belongsToMainFile(declaration->getLocation(), sourceManager_);
    }

    bool isTraceableCall(const CallExpr* expression) const {
        if (const auto* operatorCall = dyn_cast<CXXOperatorCallExpr>(expression)) {
            if (operatorCall->getOperator() != OO_Call) {
                return false;
            }
        }

        const FunctionDecl* callee = expression->getDirectCallee();
        if (callee != nullptr) {
            if (isTraceRuntimeName(callee->getNameAsString())) {
                return false;
            }
            if (callee->isImplicit() || isSpecialMethod(callee)) {
                return false;
            }
            if (isLambdaCallOperator(callee)) {
                return true;
            }
            if (callee->getOverloadedOperator() != OO_None) {
                return false;
            }
            if (declarationBelongsToMainFile(callee)) {
                return true;
            }
        }

        std::string calleeText = invocationCalleeText(expression);
        const std::string name = lastIdentifier(calleeText);
        return !name.empty() && callableNames_.count(name) != 0;
    }

    bool isOutputStream(const Expr* expression) const {
        if (expression == nullptr) {
            return false;
        }
        const std::string type = expression->getType().getAsString();
        return type.find("ostream") != std::string::npos ||
               type.find("basic_ostream") != std::string::npos;
    }

    bool isStreamManipulator(const Expr* expression) const {
        std::string text = trim(sourceText(expression->getSourceRange()));
        return text == "endl" ||
               text == "std::endl" ||
               text == "flush" ||
               text == "std::flush" ||
               text == "ends" ||
               text == "std::ends";
    }

    std::string invocationCalleeText(const CallExpr* expression) const {
        std::string original = sourceText(expression->getSourceRange());
        int depth = 0;
        bool inString = false;
        bool inChar = false;
        bool escaped = false;

        for (size_t i = 0; i < original.size(); ++i) {
            const char ch = original[i];
            if (inString) {
                if (escaped) {
                    escaped = false;
                } else if (ch == '\\') {
                    escaped = true;
                } else if (ch == '"') {
                    inString = false;
                }
                continue;
            }
            if (inChar) {
                if (escaped) {
                    escaped = false;
                } else if (ch == '\\') {
                    escaped = true;
                } else if (ch == '\'') {
                    inChar = false;
                }
                continue;
            }
            if (ch == '"') {
                inString = true;
                continue;
            }
            if (ch == '\'') {
                inChar = true;
                continue;
            }
            if (ch == '<') {
                ++depth;
            } else if (ch == '>' && depth > 0) {
                --depth;
            } else if (ch == '(' && depth == 0) {
                return trim(original.substr(0, i));
            }
        }

        return trim(sourceText(expression->getCallee()->getSourceRange()));
    }

    std::string callEventName(const CallExpr* expression) const {
        const FunctionDecl* callee = expression->getDirectCallee();
        if (callee != nullptr &&
            !callee->getNameAsString().empty() &&
            callee->getNameAsString() != "operator()") {
            return callee->getNameAsString();
        }
        return lastIdentifier(invocationCalleeText(expression));
    }

    void addCallReplacement(const CallExpr* expression) {
        const std::optional<std::pair<unsigned, unsigned>> offsets =
            charOffsets(expression->getSourceRange());
        if (!offsets.has_value()) {
            return;
        }

        TextReplacement replacement;
        replacement.begin = offsets->first;
        replacement.end = offsets->second;
        replacement.priority = 20;
        replacement.text = buildCallExpression(expression);
        textReplacements_.push_back(std::move(replacement));
    }

    void addPrintReplacement(const Expr* expression) {
        const std::optional<std::pair<unsigned, unsigned>> offsets =
            charOffsets(expression->getSourceRange());
        if (!offsets.has_value()) {
            return;
        }

        const std::string original = trim(sourceText(expression->getSourceRange()));
        TextReplacement replacement;
        replacement.begin = offsets->first;
        replacement.end = offsets->second;
        replacement.priority = 40;
        replacement.text =
            "__trace.printValue(" +
            jsonStringLiteral(original) +
            ", (" +
            buildExpression(expression) +
            "))";
        textReplacements_.push_back(std::move(replacement));
    }

    std::string buildExpression(const Expr* expression) const {
        if (expression == nullptr) {
            return "";
        }

        const Expr* ignored = expression->IgnoreImplicit();
        if (const auto* call = dyn_cast<CallExpr>(ignored)) {
            if (isTraceableCall(call)) {
                return buildCallExpression(call);
            }
        }

        std::string text = sourceText(expression->getSourceRange());
        std::vector<TextReplacement> nested;
        collectNestedCallReplacements(expression, nested);

        const std::optional<unsigned> base =
            fileOffset(expression->getBeginLoc(), sourceManager_);
        if (!base.has_value()) {
            return text;
        }

        nested = filterReplacements(std::move(nested));
        std::sort(nested.begin(), nested.end(), [](const auto& lhs, const auto& rhs) {
            return lhs.begin > rhs.begin;
        });
        for (const TextReplacement& replacement : nested) {
            if (replacement.begin < *base || replacement.end < replacement.begin) {
                continue;
            }
            const unsigned localBegin = replacement.begin - *base;
            const unsigned localEnd = replacement.end - *base;
            if (localEnd <= text.size()) {
                text.replace(localBegin, localEnd - localBegin, replacement.text);
            }
        }
        return text;
    }

    std::string buildCallExpression(const CallExpr* expression) const {
        const std::string eventName = callEventName(expression);
        const std::string original = trim(sourceText(expression->getSourceRange()));
        const std::string calleeText = invocationCalleeText(expression);

        std::string declarations;
        std::vector<std::string> forwardedArgs;
        unsigned firstArgument = 0;
        if (const auto* operatorCall = dyn_cast<CXXOperatorCallExpr>(expression)) {
            if (operatorCall->getOperator() == OO_Call && expression->getNumArgs() > 0) {
                firstArgument = 1;
            }
        }

        unsigned emittedIndex = 0;
        for (unsigned index = firstArgument; index < expression->getNumArgs(); ++index) {
            const Expr* argument = expression->getArg(index);
            if (argument == nullptr) {
                continue;
            }

            const std::string argumentSource =
                trim(sourceText(argument->getSourceRange()));
            const std::string local = "__trace_arg" + std::to_string(emittedIndex);
            declarations +=
                "auto " + local +
                " = __trace.captureArgument(" +
                jsonStringLiteral(eventName) +
                ", " +
                std::to_string(emittedIndex) +
                ", " +
                jsonStringLiteral(argumentSource) +
                ", (" +
                buildExpression(argument) +
                ")); ";
            forwardedArgs.push_back(local + ".get()");
            ++emittedIndex;
        }

        std::string joinedArgs;
        for (size_t index = 0; index < forwardedArgs.size(); ++index) {
            if (index != 0) {
                joinedArgs += ", ";
            }
            joinedArgs += forwardedArgs[index];
        }

        return "__trace.call(" +
            jsonStringLiteral(eventName) +
            ", " +
            jsonStringLiteral(original) +
            ", [&]() { " +
            declarations +
            "return " +
            calleeText +
            "(" +
            joinedArgs +
            "); })";
    }

    void collectNestedCallReplacements(
        const Stmt* root,
        std::vector<TextReplacement>& replacements) const {
        if (root == nullptr) {
            return;
        }

        for (const Stmt* child : root->children()) {
            if (child == nullptr) {
                continue;
            }

            const auto* childExpression = dyn_cast<Expr>(child);
            const auto* call =
                childExpression == nullptr
                    ? nullptr
                    : dyn_cast<CallExpr>(childExpression->IgnoreImplicit());
            if (call != nullptr && isTraceableCall(call)) {
                const std::optional<std::pair<unsigned, unsigned>> offsets =
                    charOffsets(call->getSourceRange());
                if (offsets.has_value()) {
                    TextReplacement replacement;
                    replacement.begin = offsets->first;
                    replacement.end = offsets->second;
                    replacement.priority = 20;
                    replacement.text = buildCallExpression(call);
                    replacements.push_back(std::move(replacement));
                    continue;
                }
            }

            collectNestedCallReplacements(child, replacements);
        }
    }

    std::vector<TextReplacement> filteredExpressionReplacements() const {
        return filterReplacements(textReplacements_);
    }

    static std::vector<TextReplacement> filterReplacements(std::vector<TextReplacement> replacements) {
        std::sort(replacements.begin(), replacements.end(), [](const auto& lhs, const auto& rhs) {
            if (lhs.begin != rhs.begin) {
                return lhs.begin < rhs.begin;
            }
            if (lhs.end != rhs.end) {
                return lhs.end > rhs.end;
            }
            return lhs.priority > rhs.priority;
        });

        std::vector<TextReplacement> kept;
        for (const TextReplacement& candidate : replacements) {
            bool covered = false;
            for (const TextReplacement& previous : kept) {
                const bool sameRange =
                    candidate.begin == previous.begin &&
                    candidate.end == previous.end;
                const bool contained =
                    candidate.begin >= previous.begin &&
                    candidate.end <= previous.end;
                if ((sameRange && candidate.priority <= previous.priority) ||
                    (!sameRange && contained)) {
                    covered = true;
                    break;
                }
            }
            if (!covered) {
                kept.push_back(candidate);
            }
        }
        return kept;
    }

    void insertRuntimeInclude(Rewriter& rewriter) const {
        bool invalid = false;
        llvm::StringRef buffer =
            sourceManager_.getBufferData(sourceManager_.getMainFileID(), &invalid);
        if (invalid || buffer.contains(RuntimeHeader)) {
            return;
        }

        rewriter.InsertText(
            sourceManager_.getLocForStartOfFile(sourceManager_.getMainFileID()),
            "#include \"" + RuntimeHeader + "\"\n",
            true,
            true);
    }
};

class TraceASTConsumer final : public ASTConsumer {
public:
    explicit TraceASTConsumer(ASTContext& context, Rewriter& rewriter)
        : visitor_(context),
          rewriter_(rewriter) {}

    void HandleTranslationUnit(ASTContext& context) override {
        visitor_.TraverseDecl(context.getTranslationUnitDecl());
        visitor_.apply(rewriter_);
    }

private:
    TraceASTRewriter visitor_;
    Rewriter& rewriter_;
};

class TraceFrontendAction final : public ASTFrontendAction {
public:
    std::unique_ptr<ASTConsumer> CreateASTConsumer(
        CompilerInstance& compiler,
        llvm::StringRef inputFile) override {
        rewriter_.setSourceMgr(
            compiler.getSourceManager(),
            compiler.getLangOpts());
        return std::make_unique<TraceASTConsumer>(
            compiler.getASTContext(),
            rewriter_);
    }

    void EndSourceFileAction() override {
        SourceManager& sourceManager = rewriter_.getSourceMgr();
        const RewriteBuffer* buffer =
            rewriter_.getRewriteBufferFor(sourceManager.getMainFileID());

        if (OutputPath == "-") {
            if (buffer == nullptr) {
                llvm::outs() << sourceManager.getBufferData(sourceManager.getMainFileID());
            } else {
                buffer->write(llvm::outs());
            }
            return;
        }

        std::error_code error;
        llvm::raw_fd_ostream output(OutputPath, error, llvm::sys::fs::OF_Text);
        if (error) {
            llvm::errs() << "error: could not open " << OutputPath << ": "
                         << error.message() << "\n";
            return;
        }
        if (buffer == nullptr) {
            output << sourceManager.getBufferData(sourceManager.getMainFileID());
        } else {
            buffer->write(output);
        }
    }

private:
    Rewriter rewriter_;
};

}  // namespace

int main(int argc, const char** argv) {
    auto optionsParser =
        CommonOptionsParser::create(argc, argv, ToolCategory);

    if (!optionsParser) {
        llvm::errs() << llvm::toString(optionsParser.takeError()) << '\n';
        return 1;
    }

    ClangTool tool(
        optionsParser->getCompilations(),
        optionsParser->getSourcePathList());

    return tool.run(newFrontendActionFactory<TraceFrontendAction>().get());
}

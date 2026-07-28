#ifndef __TRACE_INJECTED
#define __TRACE_INJECTED 1

#include <array>
#include <deque>
#include <functional>
#include <iostream>
#include <list>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <tuple>
#include <type_traits>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

class __TraceWriter {
public:
    __TraceWriter() {
        std::cerr << std::nounitbuf;
    }

    ~__TraceWriter() {
        std::cerr.flush();
    }

    struct Scope {
        __TraceWriter* writer = nullptr;
        long long call_id = 0;
        long long parent_call_id = 0;
        std::string function;
        bool active = false;

        Scope() = default;
        Scope(__TraceWriter* owner, long long id, long long parent, const char* name)
            : writer(owner), call_id(id), parent_call_id(parent), function(name), active(true) {}
        Scope(const Scope&) = delete;
        Scope& operator=(const Scope&) = delete;
        Scope(Scope&& other) noexcept
            : writer(other.writer),
              call_id(other.call_id),
              parent_call_id(other.parent_call_id),
              function(std::move(other.function)),
              active(other.active) {
            other.active = false;
        }
        Scope& operator=(Scope&& other) noexcept {
            if (this != &other) {
                if (active && writer != nullptr) {
                    writer->leaveScope(*this, "scope_exit");
                }
                writer = other.writer;
                call_id = other.call_id;
                parent_call_id = other.parent_call_id;
                function = std::move(other.function);
                active = other.active;
                other.active = false;
            }
            return *this;
        }
        ~Scope() {
            if (active && writer != nullptr) {
                writer->leaveScope(*this, "scope_exit");
            }
        }
    };

    template <typename T>
    class ArgumentValue {
    public:
        using Raw = std::remove_reference_t<T>;
        using Stored = std::conditional_t<
            std::is_lvalue_reference_v<T>,
            std::reference_wrapper<Raw>,
            Raw>;

        explicit ArgumentValue(T&& value) : value_(store(std::forward<T>(value))) {}

        decltype(auto) get() {
            if constexpr (std::is_lvalue_reference_v<T>) {
                return value_.get();
            } else {
                return std::move(value_);
            }
        }

    private:
        Stored value_;

        static Stored store(T&& value) {
            if constexpr (std::is_lvalue_reference_v<T>) {
                return std::ref(value);
            } else {
                return std::forward<T>(value);
            }
        }
    };

    Scope functionEnter(const char* function) {
        const long long parent = currentCallId();
        const long long id = next_call_id_++;
        const long long depth = static_cast<long long>(stack_.size());
        stack_.push_back({id, parent, function});

        prefix("call_enter");
        field("callId", id);
        field("parentCallId", parent);
        field("depth", depth);
        stringField("function", function);
        std::cerr << "}\n";

        return Scope(this, id, parent, function);
    }

    template <typename T>
    void parameter(const Scope& scope, const char* name, const T& value) {
        prefix("function_param");
        field("callId", scope.call_id);
        stringField("function", scope.function);
        stringField("name", name);
        valueField("value", value);
        std::cerr << "}\n";
    }

    template <typename T>
    T& returnValue(Scope& scope, const char* expression, T& value) {
        prefix("return_value");
        field("callId", scope.call_id);
        stringField("function", scope.function);
        stringField("expression", expression);
        valueField("value", value);
        std::cerr << "}\n";

        leaveScope(scope, "return", &value);
        return value;
    }

    template <
        typename T,
        typename = std::enable_if_t<!std::is_lvalue_reference_v<T&&>>>
    std::decay_t<T> returnValue(Scope& scope, const char* expression, T&& value) {
        std::decay_t<T> stored = std::forward<T>(value);
        prefix("return_value");
        field("callId", scope.call_id);
        stringField("function", scope.function);
        stringField("expression", expression);
        valueField("value", stored);
        std::cerr << "}\n";

        leaveScope(scope, "return", &stored);
        return stored;
    }

    void returnVoid(Scope& scope) {
        prefix("return_void");
        field("callId", scope.call_id);
        stringField("function", scope.function);
        std::cerr << "}\n";

        leaveScope(scope, "return");
    }

    template <typename T>
    decltype(auto) argument(const char* callee, int index, const char* expression, T&& value) {
        prefix("call_arg");
        field("callerCallId", currentCallId());
        stringField("callee", callee);
        field("index", index);
        stringField("expression", expression);
        valueField("value", value);
        std::cerr << "}\n";

        return std::forward<T>(value);
    }

    template <typename T>
    ArgumentValue<T> captureArgument(const char* callee, int index, const char* expression, T&& value) {
        argument(callee, index, expression, value);
        return ArgumentValue<T>(std::forward<T>(value));
    }

    template <typename F>
    decltype(auto) call(const char* callee, const char* expression, F&& fn) {
        const long long caller = currentCallId();

        prefix("function_call");
        field("callerCallId", caller);
        stringField("callee", callee);
        stringField("expression", expression);
        std::cerr << "}\n";

        using Result = std::invoke_result_t<F>;
        if constexpr (std::is_void_v<Result>) {
            std::forward<F>(fn)();
            prefix("function_result");
            field("callerCallId", caller);
            stringField("callee", callee);
            stringField("expression", expression);
            nullField("value");
            std::cerr << "}\n";
            return;
        } else {
            Result value = std::forward<F>(fn)();
            prefix("function_result");
            field("callerCallId", caller);
            stringField("callee", callee);
            stringField("expression", expression);
            valueField("value", value);
            std::cerr << "}\n";
            return value;
        }
    }

    template <typename T>
    decltype(auto) printValue(const char* expression, T&& value) {
        prefix("cout_value");
        field("callId", currentCallId());
        stringField("expression", expression);
        valueField("value", value);
        std::cerr << "}\n";

        return std::forward<T>(value);
    }

    void leaveScope(Scope& scope, const char* reason) {
        if (!scope.active) {
            return;
        }

        prefix("call_exit");
        field("callId", scope.call_id);
        field("parentCallId", scope.parent_call_id);
        stringField("function", scope.function);
        stringField("reason", reason);
        std::cerr << "}\n";

        popFrame(scope.call_id);
        scope.active = false;
    }

    template <typename T>
    void leaveScope(Scope& scope, const char* reason, const T* value) {
        if (!scope.active) {
            return;
        }

        prefix("call_return");
        field("callId", scope.call_id);
        field("parentCallId", scope.parent_call_id);
        stringField("function", scope.function);
        stringField("reason", reason);
        valueField("value", *value);
        std::cerr << "}\n";

        popFrame(scope.call_id);
        scope.active = false;
    }

private:
    struct Frame {
        long long id = 0;
        long long parent_id = 0;
        std::string function;
    };

    template <typename T, typename = void>
    struct CanStream : std::false_type {};

    template <typename T>
    struct CanStream<
        T,
        std::void_t<decltype(std::declval<std::ostream&>() << std::declval<const T&>())>>
        : std::true_type {};

    long long sequence_ = 0;
    long long next_call_id_ = 1;
    std::vector<Frame> stack_;

    long long currentCallId() const {
        return stack_.empty() ? 0 : stack_.back().id;
    }

    void popFrame(long long call_id) {
        if (!stack_.empty() && stack_.back().id == call_id) {
            stack_.pop_back();
            return;
        }

        for (auto it = stack_.rbegin(); it != stack_.rend(); ++it) {
            if (it->id == call_id) {
                stack_.erase(std::next(it).base());
                return;
            }
        }
    }

    void prefix(const char* event) {
        std::cerr << "{\"sequence\":" << ++sequence_ << ",\"event\":";
        writeJsonString(event);
    }

    template <typename T>
    void field(const char* name, T value) {
        std::cerr << ',';
        writeJsonString(name);
        std::cerr << ':' << value;
    }

    void stringField(const char* name, const std::string& value) {
        std::cerr << ',';
        writeJsonString(name);
        std::cerr << ':';
        writeJsonString(value);
    }

    void stringField(const char* name, const char* value) {
        std::cerr << ',';
        writeJsonString(name);
        std::cerr << ':';
        writeJsonString(value == nullptr ? "" : value);
    }

    void nullField(const char* name) {
        std::cerr << ',';
        writeJsonString(name);
        std::cerr << ":null";
    }

    template <typename T>
    void valueField(const char* name, const T& value) {
        std::cerr << ',';
        writeJsonString(name);
        std::cerr << ':';
        writeJsonValue(value);
    }

    void writeJsonString(const char* value) {
        writeJsonString(std::string(value == nullptr ? "" : value));
    }

    void writeJsonString(const std::string& value) {
        std::cerr << '"';
        for (char ch : value) {
            switch (ch) {
                case '\\': std::cerr << "\\\\"; break;
                case '"': std::cerr << "\\\""; break;
                case '\n': std::cerr << "\\n"; break;
                case '\r': std::cerr << "\\r"; break;
                case '\t': std::cerr << "\\t"; break;
                default:
                    if (static_cast<unsigned char>(ch) < 0x20) {
                        std::cerr << "\\u00";
                        const char* hex = "0123456789abcdef";
                        std::cerr << hex[(ch >> 4) & 0xf] << hex[ch & 0xf];
                    } else {
                        std::cerr << ch;
                    }
            }
        }
        std::cerr << '"';
    }

    void writeJsonValue(bool value) {
        std::cerr << (value ? "true" : "false");
    }

    void writeJsonValue(char value) {
        writeJsonString(std::string(1, value));
    }

    void writeJsonValue(const char* value) {
        writeJsonString(value == nullptr ? "" : value);
    }

    void writeJsonValue(char* value) {
        writeJsonString(value == nullptr ? "" : value);
    }

    void writeJsonValue(const std::string& value) {
        writeJsonString(value);
    }

    template <size_t N>
    void writeJsonValue(const char (&value)[N]) {
        writeJsonString(value);
    }

    template <typename T, size_t N>
    void writeJsonValue(const std::array<T, N>& values) {
        writeSequence(values.begin(), values.end());
    }

    template <typename T>
    void writeJsonValue(const std::vector<T>& values) {
        writeSequence(values.begin(), values.end());
    }

    template <typename T>
    void writeJsonValue(const std::deque<T>& values) {
        writeSequence(values.begin(), values.end());
    }

    template <typename T>
    void writeJsonValue(const std::list<T>& values) {
        writeSequence(values.begin(), values.end());
    }

    template <typename T>
    void writeJsonValue(const std::set<T>& values) {
        writeSequence(values.begin(), values.end());
    }

    template <typename T>
    void writeJsonValue(const std::unordered_set<T>& values) {
        writeSequence(values.begin(), values.end());
    }

    template <typename K, typename V>
    void writeJsonValue(const std::map<K, V>& values) {
        writeAssociative(values.begin(), values.end());
    }

    template <typename K, typename V>
    void writeJsonValue(const std::unordered_map<K, V>& values) {
        writeAssociative(values.begin(), values.end());
    }

    template <typename T>
    void writeJsonValue(const std::optional<T>& value) {
        if (value.has_value()) {
            writeJsonValue(*value);
        } else {
            std::cerr << "null";
        }
    }

    template <typename A, typename B>
    void writeJsonValue(const std::pair<A, B>& value) {
        std::cerr << '[';
        writeJsonValue(value.first);
        std::cerr << ',';
        writeJsonValue(value.second);
        std::cerr << ']';
    }

    template <typename... Ts>
    void writeJsonValue(const std::tuple<Ts...>& value) {
        std::cerr << '[';
        writeTuple(value, std::index_sequence_for<Ts...>{});
        std::cerr << ']';
    }

    template <typename T>
    void writeJsonValue(const T& value) {
        using Decayed = std::decay_t<T>;
        if constexpr (std::is_arithmetic_v<Decayed>) {
            std::cerr << value;
        } else if constexpr (CanStream<T>::value) {
            std::ostringstream out;
            out << value;
            writeJsonString(out.str());
        } else {
            writeJsonString("<unprintable>");
        }
    }

    template <typename Iterator>
    void writeSequence(Iterator begin, Iterator end) {
        std::cerr << '[';
        bool first = true;
        for (Iterator it = begin; it != end; ++it) {
            if (!first) {
                std::cerr << ',';
            }
            writeJsonValue(*it);
            first = false;
        }
        std::cerr << ']';
    }

    template <typename Iterator>
    void writeAssociative(Iterator begin, Iterator end) {
        std::cerr << '[';
        bool first = true;
        for (Iterator it = begin; it != end; ++it) {
            if (!first) {
                std::cerr << ',';
            }
            writeJsonValue(*it);
            first = false;
        }
        std::cerr << ']';
    }

    template <typename Tuple, size_t... Indices>
    void writeTuple(const Tuple& value, std::index_sequence<Indices...>) {
        bool first = true;
        ((std::cerr << (first ? "" : ","),
          writeJsonValue(std::get<Indices>(value)),
          first = false),
         ...);
    }
};

static __TraceWriter __trace;

#endif

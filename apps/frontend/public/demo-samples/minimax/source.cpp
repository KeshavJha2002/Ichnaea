#include <algorithm>
#include <limits>
#include <vector>

using namespace std;

int evaluateLeaf(const vector<int>& leafValues, int leafIndex) {
    return leafValues[leafIndex];
}

int minimax(
    const vector<int>& leafValues,
    int depth,
    int maximumDepth,
    int nodeIndex,
    bool maximizingPlayer,
    int alpha,
    int beta
) {
    if (depth == maximumDepth) {
        return evaluateLeaf(leafValues, nodeIndex);
    }

    if (maximizingPlayer) {
        int bestValue = numeric_limits<int>::min();

        for (int child = 0; child < 2; ++child) {
            int childIndex = nodeIndex * 2 + child;

            int childValue = minimax(
                leafValues,
                depth + 1,
                maximumDepth,
                childIndex,
                false,
                alpha,
                beta
            );

            bestValue = max(bestValue, childValue);
            alpha = max(alpha, bestValue);

            if (alpha >= beta) {
                break;
            }
        }

        return bestValue;
    }

    int bestValue = numeric_limits<int>::max();

    for (int child = 0; child < 2; ++child) {
        int childIndex = nodeIndex * 2 + child;

        int childValue = minimax(
            leafValues,
            depth + 1,
            maximumDepth,
            childIndex,
            true,
            alpha,
            beta
        );

        bestValue = min(bestValue, childValue);
        beta = min(beta, bestValue);

        if (beta <= alpha) {
            break;
        }
    }

    return bestValue;
}

int findBestScore(const vector<int>& leafValues) {
    constexpr int maximumDepth = 3;

    return minimax(
        leafValues,
        0,
        maximumDepth,
        0,
        true,
        numeric_limits<int>::min(),
        numeric_limits<int>::max()
    );
}

int main() {
    const vector<int> leafValues = {
        3, 5, 6, 9,
        1, 2, 0, -1
    };

    int bestScore = findBestScore(leafValues);
    return bestScore;
}
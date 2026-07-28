#include <vector>
using namespace std;

struct Node {
    int value;
    Node* left;
    Node* right;

    Node(int v) : value(v), left(nullptr), right(nullptr) {}
};

Node* buildBalancedBST(const vector<int>& values, int left, int right) {
    if (left > right) {
        return nullptr;
    }

    int mid = left + (right - left) / 2;
    Node* root = new Node(values[mid]);
    root->left = buildBalancedBST(values, left, mid - 1);
    root->right = buildBalancedBST(values, mid + 1, right);
    return root;
}

int sumTree(Node* root) {
    if (root == nullptr) {
        return 0;
    }
    return root->value + sumTree(root->left) + sumTree(root->right);
}

int runBSTExample() {
    vector<int> values = {1,2,3,4,5,6,7,8,9,10,11,12,13,14,15};
    Node* root = buildBalancedBST(values, 0, (int)values.size() - 1);
    return sumTree(root);
}

int main() {
    return runBSTExample();
}
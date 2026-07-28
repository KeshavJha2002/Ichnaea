int countDigits(int number) {
    if (number == 0) {
        return 1;
    }

    int digits = 0;

    while (number > 0) {
        digits = digits + 1;
        number = number / 10;
    }

    return digits;
}

int powerOfTen(int exponent) {
    int result = 1;

    for (int i = 0; i < exponent; i = i + 1) {
        result = result * 10;
    }

    return result;
}

int maximum(int first, int second) {
    if (first > second) {
        return first;
    }

    return second;
}

int karatsuba(int first, int second) {
    if (first < 10 || second < 10) {
        return first * second;
    }

    int digits = maximum(
        countDigits(first),
        countDigits(second)
    );

    int half = digits / 2;
    int divisor = powerOfTen(half);

    int firstHigh = first / divisor;
    int firstLow = first % divisor;

    int secondHigh = second / divisor;
    int secondLow = second % divisor;

    int lowProduct = karatsuba(firstLow, secondLow);
    int highProduct = karatsuba(firstHigh, secondHigh);

    int combinedProduct = karatsuba(
        firstHigh + firstLow,
        secondHigh + secondLow
    );

    int middleProduct =
        combinedProduct - highProduct - lowProduct;

    return (
        highProduct * powerOfTen(2 * half)
        + middleProduct * divisor
        + lowProduct
    );
}

int multiplyNumbers() {
    return karatsuba(1234, 5678);
}

int main() {
    return multiplyNumbers();
}
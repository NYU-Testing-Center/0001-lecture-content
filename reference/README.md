# CS 1 Quiz and Exam Reference: Python

This is the Python reference you can open during CS 1 (CSCI-UA 1) quizzes and exams in PrairieTest. Every quiz and the final exam show this same reference as their first page, so you can study from it beforehand.

Use your browser's find (Ctrl/Cmd + F) to search this page.

## Contents

- [1. Numbers and arithmetic](#1-numbers-and-arithmetic)
- [2. Strings](#2-strings)
- [3. Lists and tuples](#3-lists-and-tuples)
- [4. Conditions and loops](#4-conditions-and-loops)
- [5. Comprehensions](#5-comprehensions)
- [6. Dictionaries, sets and counting](#6-dictionaries-sets-and-counting)
- [7. Reading and writing files](#7-reading-and-writing-files)
- [8. Functions](#8-functions)
- [9. Useful built-in functions](#9-useful-built-in-functions)
- [10. Iterators and generators](#10-iterators-and-generators)
- [11. Decorators](#11-decorators)
- [12. reduce](#12-reduce)
- [13. SymPy: isprime](#13-sympy-isprime)
- [14. Errors and how to read them](#14-errors-and-how-to-read-them)
- [15. Classes](#15-classes)

### 1. Numbers and arithmetic

Python has two main kinds of numbers: *integers* (`int`), which are whole numbers of any size, and *floating-point numbers* (`float`), which have a decimal point. Integers never overflow in Python, so you can compute very large values exactly.

There are two kinds of division. The `/` operator always produces a float, even when the result is a whole number. The `//` operator performs *floor division*: it divides and rounds down to an integer. The `%` operator gives the *remainder* after division, which makes it the standard way to test divisibility: `n % k == 0` is true exactly when `k` divides `n` evenly. Exponentiation uses `**`.

```python
7 / 2        # 3.5
6 / 2        # 3.0   (still a float)
7 // 2       # 3
7 % 2        # 1     (so 7 is odd)
10 % 5 == 0  # True  (5 divides 10)
2 ** 10      # 1024
```

Comparisons (`==`, `!=`, `<`, `<=`, `>`, `>=`) produce `True` or `False`, and can be chained, so `0 <= x < 10` checks that `x` lies in a range. Combine conditions with `and`, `or` and `not`. Note that `=` assigns a value while `==` tests equality.

To convert between types, call the type as a function: `int("42")` turns text into an integer, `float("3.5")` into a float, and `str(10)` turns a number into text. `round(x, n)` rounds to `n` decimal places, and `abs(x)` gives the absolute value. Shorthand operators such as `x += 1` update a variable in place (also `-=`, `*=`, `//=` and so on).

#### The math module

More mathematical functions live in the `math` module, which you import once at the top of your program.

```python
import math
math.sqrt(16)          # 4.0   (square root, as a float)
math.isqrt(17)         # 4     (integer square root, rounded down)
math.floor(2.7)        # 2
math.ceil(2.1)         # 3
math.gcd(12, 18)       # 6     (greatest common divisor)
math.prod([2, 3, 4])   # 24    (product of a sequence)
math.inf               # a value larger than any number
```

### 2. Strings

A string is a sequence of characters, written in single or double quotes. You can find its length with `len`, look up individual characters by position, and loop over its characters with `for ch in s:`. Positions (*indexes*) start at 0; negative indexes count from the end, so `s[-1]` is the last character.

A *slice* `s[start:end]` extracts part of a string. The start position is included and the end position is excluded, so `s[1:4]` has three characters. Either end can be omitted to mean "from the beginning" or "to the end". A third number sets the step, and a step of `-1` walks backwards, which reverses the string.

```python
s = "hello world"
len(s)          # 11
s[0], s[-1]     # 'h', 'd'
s[1:4]          # 'ell'
s[:5], s[6:]    # 'hello', 'world'
s[::-1]         # 'dlrow olleh'
```

Strings are *immutable*: you cannot change one in place. Methods such as `upper` or `replace` return a new string and leave the original unchanged, so remember to use or store the result. The `in` operator tests whether one string appears inside another.

```python
"lo" in s                 # True
s.upper(), s.lower()      # 'HELLO WORLD', 'hello world'
s.startswith("he")        # True
s.endswith("ld")          # True
s.find("o")               # 4   (position of the first match, or -1)
s.count("o")              # 2
s.replace("o", "0")       # 'hell0 w0rld'
"  hi\n".strip()          # 'hi'  (removes surrounding whitespace)
"abc".isalpha()           # True (all letters)
"123".isdigit()           # True (all digits)
```

#### Splitting and joining

`split` breaks a string into a list of pieces. With no argument it splits on any run of whitespace (spaces, tabs, newlines), which is the usual way to separate words or numbers on a line. Give it a separator to split on something else. `join` does the reverse: it is called on the separator and glues a list of strings together.

```python
"one two  three".split()     # ['one', 'two', 'three']
"a,b,c".split(",")           # ['a', 'b', 'c']
"-".join(["a", "b", "c"])    # 'a-b-c'
```

#### Formatting output

An *f-string* (a string with an `f` before the opening quote) lets you insert values directly into text by writing expressions inside braces. A format code after a colon controls how a number is shown.

```python
name, n = "Ann", 3
f"{name} has {n} items"   # 'Ann has 3 items'
f"{3.14159:.2f}"          # '3.14'       (two decimal places)
f"{1234567:,}"            # '1,234,567'  (thousands separators)
```

### 3. Lists and tuples

A list holds an ordered collection of values, written in square brackets. Lists use the same indexing and slicing rules as strings, but unlike strings they are *mutable*: you can add, remove and change items. Lists can hold any mix of values, including other lists.

```python
xs = [3, 1, 4, 1, 5]
xs[0], xs[-1]      # 3, 5
xs[1:3]            # [1, 4]
xs[0] = 9          # replace an item
len(xs), sum(xs), min(xs), max(xs)
```

The most common way to build a list is to start with an empty list and `append` items one at a time inside a loop. Other methods insert, remove or search for items. Note that `xs.sort()` sorts the list *in place* and returns `None`, whereas the built-in function `sorted(xs)` returns a new sorted list and leaves the original alone.

```python
result = []
for x in xs:
    result.append(x * 10)

xs.extend([2, 6])      # add several items to the end
xs.insert(0, 7)        # insert 7 at position 0
xs.pop()               # remove and return the last item
xs.remove(1)           # remove the first occurrence of 1
xs.index(4)            # position of the first 4
xs.count(1)            # how many times 1 appears
xs.sort()              # sort in place
sorted(xs, reverse=True)     # new list, largest first
sorted(words, key=len)       # new list, ordered by length
```

A list of lists represents a table: `grid[r]` is a row and `grid[r][c]` a single cell. `[0] * 3` creates a list of three zeros.

#### Tuples

A tuple is like a list but immutable, written with parentheses. Tuples are often used to group a few related values. *Unpacking* assigns the parts of a tuple (or list) to separate variables in one step, which also gives a neat way to swap two variables.

```python
point = (3, 4)
x, y = point      # x is 3, y is 4
a, b = b, a       # swap a and b
```

### 4. Conditions and loops

Python uses *indentation* to group statements: everything indented under an `if`, `for`, `while` or `def` line belongs to it. Use a consistent indent (four spaces is standard). An `if` statement can be followed by any number of `elif` branches and an optional `else`; the first branch whose condition is true runs.

```python
if x > 0:
    print("positive")
elif x == 0:
    print("zero")
else:
    print("negative")
```

#### for loops

A `for` loop runs once for each item in a sequence such as a list, a string, the lines of a file, or a `range`. `range(stop)` counts from 0 up to but not including `stop`; `range(start, stop, step)` lets you choose the start and step, and a negative step counts down.

```python
for i in range(5):           # 0, 1, 2, 3, 4
for i in range(2, 10, 3):    # 2, 5, 8
for i in range(10, 0, -1):   # 10, 9, ..., 1
for ch in "abc":             # 'a', 'b', 'c'
```

When you need both the position and the item, use `enumerate`. To walk through two sequences side by side, use `zip`, which stops at the end of the shorter one.

```python
for i, name in enumerate(["a", "b"]):   # (0, 'a'), (1, 'b')
    print(i, name)
for x, y in zip([1, 2], [10, 20]):      # (1, 10), (2, 20)
    print(x + y)
```

#### while loops

A `while` loop repeats as long as its condition stays true. It is the natural choice when you do not know in advance how many steps you need, for example when you keep going until a value passes some limit. Make sure something inside the loop eventually makes the condition false, or the loop will run forever.

```python
n = 1
while n < 1000:
    n = n * 2
print(n)   # 1024
```

Inside either kind of loop, `break` leaves the loop immediately and `continue` skips the rest of the current pass and moves on to the next one. A loop may also have an `else` block, which runs only if the loop ended without hitting `break`; this is handy for "search, and do something if nothing was found".

### 5. Comprehensions

A *list comprehension* builds a new list from an existing sequence in a single expression. It reads like a sentence: "the value, for each item in the sequence, if a condition holds". It is equivalent to an empty list plus a loop that appends, but shorter and usually clearer.

```python
nums = [1, 2, 3, 4, 5, 6]
[x * x for x in nums]            # [1, 4, 9, 16, 25, 36]
[x for x in nums if x % 2 == 0]  # [2, 4, 6]  (keep only even numbers)

# the same as the second comprehension, written as a loop:
evens = []
for x in nums:
    if x % 2 == 0:
        evens.append(x)
```

You can combine several conditions with `and`/`or`, use a conditional expression to choose between two values, and include more than one `for` clause (the first one is the outer loop). The same syntax with braces builds a set or a dictionary, and with no brackets at all inside a function call it produces values one at a time, which works well with `sum`, `min`, `max`, `any` and `all`.

```python
["big" if x > 3 else "small" for x in nums]
[(i, j) for i in range(2) for j in range(3)]   # 6 pairs
{w: len(w) for w in ["hi", "hello"]}          # {'hi': 2, 'hello': 5}
sum(x * x for x in nums)                       # 91
```

### 6. Dictionaries, sets and counting

A *dictionary* maps keys to values, like a lookup table. Keys are usually strings or numbers and must be unique; looking up a key is fast no matter how large the dictionary is. Reading a key that is not present raises a `KeyError`, so use `get` with a default when a key might be missing. Looping over a dictionary gives its keys; use `items()` to get key–value pairs.

```python
ages = {"ann": 20, "bob": 22}
ages["cat"] = 19          # add a new key (or update an existing one)
ages["ann"]               # 20
ages.get("dan", 0)        # 0  (default because "dan" is missing)
"bob" in ages             # True  (tests the keys)
for name, age in ages.items():
    print(name, age)
max(ages, key=ages.get)   # the key with the largest value: 'bob'
```

A common pattern is counting: start each count at zero the first time you see a key, then add one. The `Counter` class in the `collections` module does this for you, and `defaultdict` creates a starting value automatically for missing keys.

```python
counts = {}
for w in ["a", "b", "a"]:
    counts[w] = counts.get(w, 0) + 1     # {'a': 2, 'b': 1}

from collections import Counter, defaultdict
Counter("banana")                   # Counter({'a': 3, 'n': 2, 'b': 1})
Counter("banana").most_common(1)    # [('a', 3)]
groups = defaultdict(list)
groups["x"].append(1)               # no need to create the list first
```

#### Sets

A *set* is an unordered collection with no duplicates. Converting a sequence to a set removes repeats, so `len(set(xs))` counts the distinct values. Sets support fast membership tests and the usual set operations.

```python
s = set("banana")     # {'b', 'a', 'n'}
s.add("z")
a = {1, 2, 3}; b = {2, 3, 4}
a | b                 # {1, 2, 3, 4}  union
a & b                 # {2, 3}        intersection
a - b                 # {1}           difference
```

### 7. Reading and writing files

`open` opens a file by name. Use it in a `with` statement, which closes the file automatically when the indented block ends. In the quiz, data files are in the same directory as your program, so the plain file name is enough.

There are three common ways to read a text file. `f.read()` returns the whole file as one string. `f.read().splitlines()` returns a list of lines without their line-ending characters. Looping with `for line in f:` reads one line at a time; each line then still ends with `"\n"`, so call `strip()` before using it.

```sql
with open("words.txt") as f:
    text = f.read()                  # one string

with open("words.txt") as f:
    lines = f.read().splitlines()    # list of lines

with open("words.txt") as f:
    for line in f:
        word = line.strip()          # remove the trailing newline
        print(word)
```

Everything read from a file is text. To work with numbers, split each line into pieces and convert each piece with `int` or `float`. A comprehension does this neatly.

```python
line = "3 7 12"
nums = [int(x) for x in line.split()]    # [3, 7, 12]
"4,5,6".split(",")                       # use a separator for comma-separated data
```

To write a file, open it with mode `"w"` (which replaces any existing contents) and call `write`; unlike `print`, it does not add a newline for you.

```sql
with open("out.txt", "w") as f:
    f.write("first line\n")
```

### 8. Functions

A function packages a piece of code under a name so you can reuse it. Define it with `def`, list its parameters in parentheses, and use `return` to send a result back to the caller. A function without a `return` statement returns `None`. Parameters can have default values, and callers can pass arguments by name.

```python
def area(width, height=1):
    return width * height

area(3)                    # 3
area(3, 4)                 # 12
area(width=3, height=4)    # 12
```

Writing a small helper function that answers one yes/no question (returning `True` or `False`) often makes a program easier to read and test. A function can return several values at once by returning a tuple, which the caller can unpack.

```python
def is_even(n):
    return n % 2 == 0

def lowest_and_highest(values):
    return min(values), max(values)

lo, hi = lowest_and_highest([3, 1, 4])   # 1, 4
```

A `lambda` is a small unnamed function written in one expression. It is mostly used as the `key` argument to `sorted`, `min` and `max`, which tells them what to compare.

```python
pairs = [("a", 3), ("b", 1)]
sorted(pairs, key=lambda p: p[1])    # [('b', 1), ('a', 3)]
```

### 9. Useful built-in functions

These functions are always available without an import.

|   |   |
|---|---|
| `print(a, b, sep=", ", end="")` | Prints values separated by `sep` (a space by default) and followed by `end` (a newline by default). Printing a list shows it in brackets, e.g. `[1, 2]`. |
| `len(x)` | Number of items in a string, list, set or dictionary. |
| `sum`, `min`, `max` | Total, smallest and largest item. `min` and `max` accept `key=` to compare by something else, and `default=` for an empty sequence. |
| `sorted(x, key=..., reverse=...)` | Returns a new sorted list. |
| `range(start, stop, step)` | A sequence of integers; `stop` is not included. |
| `enumerate(x)`, `zip(a, b)` | Index–item pairs; items from two sequences side by side. `zip(*rows)` turns a list of rows into columns. |
| `any(x)`, `all(x)` | True if at least one item / every item is true. |
| `list`, `tuple`, `set`, `dict` | Create an empty collection or convert another sequence. |
| `map(f, x)`, `filter(f, x)` | Apply `f` to every item / keep the items for which `f` is true. Wrap in `list()` to see the result. |
| `divmod(a, b)` | Quotient and remainder together: `divmod(7, 2)` is `(3, 1)`. |
| `type(x)`, `isinstance(x, int)` | Check what kind of value you have. |

### 10. Iterators and generators

An *iterable* is anything a `for` loop can walk through: lists, strings, ranges, dictionaries, files and more. Behind the scenes, the loop asks the iterable for an *iterator*, an object that hands out one item at a time and remembers where it is. You can do the same by hand with `iter` and `next`; when there are no items left, `next` raises `StopIteration`, which is how a `for` loop knows to stop.

```python
it = iter(["a", "b"])
next(it)      # 'a'
next(it)      # 'b'
next(it)      # raises StopIteration
next(it, None)   # a default instead of an error when exhausted
```

An iterator can only be used once: after it has been run to the end it stays empty. If you need the values again, store them in a list with `list(...)`.

#### Generator functions

A *generator function* is an easy way to write your own iterator. It looks like an ordinary function but uses `yield` instead of `return`. Calling it does not run the body; it returns a generator. Each time the generator is asked for a value, the function runs until the next `yield`, hands that value out, and pauses there, keeping all its local variables, until the next value is requested. When the function ends, the generator is exhausted.

```python
def countdown(n):
    while n > 0:
        yield n
        n -= 1

for x in countdown(3):
    print(x)            # 3, 2, 1
list(countdown(4))      # [4, 3, 2, 1]
```

Because values are produced only when needed, a generator can describe a very long or even endless sequence without storing it in memory. Just make sure the code that consumes an endless generator stops, for example with `break`.

```python
def squares():
    n = 1
    while True:          # endless
        yield n * n
        n += 1

for sq in squares():
    if sq > 50:
        break
    print(sq)            # 1, 4, 9, 16, 25, 36, 49
```

#### Generator expressions

A generator expression is a comprehension written with parentheses instead of square brackets. It produces its values lazily, one at a time, instead of building a list first. Inside a function call you can leave out the extra parentheses.

```python
gen = (x * x for x in range(5))
sum(gen)                           # 30
max(len(w) for w in ["hi", "hello"])   # 5
```

#### The itertools module

The `itertools` module has building blocks for working with iterators.

```python
import itertools
itertools.count(10)                  # 10, 11, 12, ... forever
itertools.islice(squares(), 3)       # the first 3 values: 1, 4, 9
itertools.takewhile(lambda x: x < 20, squares())   # 1, 4, 9, 16
itertools.chain([1, 2], [3])         # 1, 2, 3
itertools.combinations("abc", 2)     # ('a','b'), ('a','c'), ('b','c')
itertools.permutations("ab")         # ('a','b'), ('b','a')
```

These return iterators; wrap them in `list(...)` to see all the values at once.

### 11. Decorators

In Python, functions are values: you can store them in variables, pass them to other functions, and return them from functions. A *decorator* uses this to wrap extra behaviour around a function without changing its code. A decorator is a function that takes a function and returns a new function, usually one that does something before and/or after calling the original.

```python
def shout(func):
    def wrapper(*args, **kwargs):
        result = func(*args, **kwargs)
        return result.upper()
    return wrapper

@shout
def greet(name):
    return "hello " + name

greet("ann")      # 'HELLO ANN'
```

Writing `@shout` above the definition is shorthand for `greet = shout(greet)`: the name `greet` now refers to the wrapper. The wrapper uses `*args` and `**kwargs` to accept whatever arguments the original function takes and pass them through unchanged.

A decorator that takes its own arguments needs one more layer: an outer function that receives the arguments and returns the actual decorator.

```python
def repeat(times):
    def decorator(func):
        def wrapper(*args, **kwargs):
            for _ in range(times):
                func(*args, **kwargs)
        return wrapper
    return decorator

@repeat(2)
def hi():
    print("hi")

hi()      # prints "hi" twice
```

Python also has useful built-in decorators. `functools.cache` remembers the results of earlier calls so a function never computes the same answer twice, which can make recursive functions dramatically faster. `functools.wraps`, used inside a decorator, keeps the original function's name and documentation on the wrapper.

```python
from functools import cache

@cache
def slow_square(n):
    print("computing", n)
    return n * n

slow_square(4)    # prints "computing 4", returns 16
slow_square(4)    # returns 16 straight from the cache
```

### 12. reduce

`reduce`, from the `functools` module, combines all the items of a sequence into a single value by applying a two-argument function over and over. It starts with the first two items, then combines that result with the third item, and so on, like a running total.

```python
from functools import reduce

reduce(lambda a, b: a + b, [1, 2, 3, 4])    # ((1 + 2) + 3) + 4 = 10
reduce(lambda a, b: a * b, [1, 2, 3, 4])    # 24
reduce(lambda a, b: a if a > b else b, [3, 9, 2])   # 9
```

An optional third argument gives a starting value. It is used as the first "running result", and it is also what `reduce` returns for an empty sequence (without it, an empty sequence raises a `TypeError`).

```python
reduce(lambda a, b: a + b, [], 0)             # 0
reduce(lambda acc, w: acc + len(w), ["hi", "hey"], 0)   # 5
```

For common cases a built-in is simpler: `sum`, `max`, `min`, `math.prod`, `any` and `all` are all reductions. The `operator` module provides named versions of the operators, e.g. `reduce(operator.mul, nums)`.

### 13. SymPy: isprime

SymPy is a library for symbolic mathematics. Its `isprime` function tells you whether an integer is a prime number (a whole number greater than 1 whose only divisors are 1 and itself). It returns `True` or `False` and is fast even for very large numbers.

```python
from sympy import isprime

isprime(7)      # True
isprime(8)      # False
isprime(1)      # False  (1 is not prime)
isprime(2)      # True   (2 is the only even prime)
```

Because it returns a boolean, `isprime` fits naturally into an `if` statement or the condition of a comprehension.

```python
[n for n in [10, 11, 12, 13] if isprime(n)]   # [11, 13]
```

### 14. Errors and how to read them

When something goes wrong, Python stops and prints a *traceback*. Read it from the bottom up: the last line names the kind of error and gives a short message, and the lines above show where in your program it happened, with the line number.

|   |   |
|---|---|
| `SyntaxError`, `IndentationError` | The code is not valid Python: look for a missing colon, bracket or quote, or inconsistent indentation. |
| `NameError` | A variable or function name is misspelled or used before it is defined. |
| `TypeError` | An operation got the wrong kind of value, e.g. `"a" + 1`; convert with `str` or `int`. |
| `ValueError` | The right type but an unusable value, e.g. `int("abc")`. |
| `IndexError` | A list or string position past the end; remember indexes start at 0. |
| `KeyError` | A dictionary key that is not present; use `in` or `.get`. |
| `ZeroDivisionError` | Division or `%` by zero. |
| `FileNotFoundError` | The file name is wrong or the file is not in the current directory. |

You can handle an error you expect instead of letting the program stop, by putting the risky code in a `try` block and saying what to do in an `except` block.

```python
try:
    value = int(text)
except ValueError:
    value = 0
```

### 15. Classes

A *class* describes a kind of object. `__init__` runs when you create an object and stores its attributes on `self`. A *method* is a function inside a class; its first parameter is always `self`, the object it was called on. A method can return a value computed from the attributes, or change the attributes to keep track of something. `__str__` sets what `print` shows.

```python
class Account:
    def __init__(self, owner, balance):
        self.owner = owner          # store each value in an attribute
        self.balance = balance
        self.deposits = 0           # an attribute that keeps track of something

    def deposit(self, amount):      # a method that changes the object
        self.balance = self.balance + amount
        self.deposits = self.deposits + 1

    def is_overdrawn(self):         # a method that returns a computed value
        return self.balance < 0

    def __str__(self):
        return f"{self.owner}: {self.balance}"

a = Account("Ana", 50)
a.deposit(25)
a.balance          # 75
a.deposits         # 1
a.is_overdrawn()   # False
print(a)           # Ana: 75
```

A function can take a list of objects and use their attributes and methods.

```python
def overdrawn_owners(accounts):
    return [acct.owner for acct in accounts if acct.is_overdrawn()]

accounts = [Account("Ana", 50), Account("Ben", -10)]
overdrawn_owners(accounts)   # ['Ben']
```

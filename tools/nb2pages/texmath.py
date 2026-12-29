"""Turn the $$...$$ formulas on the slides into MathML, which browsers draw by themselves.

Covers the LaTeX commands that the lectures use. A formula with any other command is left
as it is, and the build says so: add the command to SYMBOLS, ACCENTS or FONTS below.
"""
import html
import re

SYMBOLS = {  # command: (tag, character)
    **{k: ("mi", v) for k, v in dict(alpha="α", beta="β", gamma="γ", delta="δ", varepsilon="ε", epsilon="ϵ", theta="θ",
                                     mu="μ", pi="π", rho="ρ", sigma="σ", tau="τ", phi="φ", chi="χ", omega="ω").items()},
    "lambda": ("mi", "λ"), "infty": ("mi", "∞"), "ln": ("mi", "ln"), "log": ("mi", "log"), "exp": ("mi", "exp"),
    "sum": ("mo", "∑"), "prod": ("mo", "∏"), "cdots": ("mo", "⋯"), "ldots": ("mo", "…"), "cdot": ("mo", "⋅"),
    "times": ("mo", "×"), "pm": ("mo", "±"), "le": ("mo", "≤"), "leq": ("mo", "≤"), "ge": ("mo", "≥"), "geq": ("mo", "≥"),
    "neq": ("mo", "≠"), "approx": ("mo", "≈"), "in": ("mo", "∈"), "to": ("mo", "→"),
}
SPACES = {",": "0.17em", ";": "0.28em", "quad": "1em", "qquad": "2em"}
ACCENTS = {"bar": "¯", "overline": "¯", "hat": "^", "widehat": "^", "tilde": "~"}
FONTS = {"mathbf": "font-weight:bold", "boldsymbol": "font-weight:bold", "mathsf": "font-family:sans-serif", "mathrm": ""}
TOKEN = re.compile(r"\\([A-Za-z]+|.)|(\d+(?:\.\d+)?)|([A-Z]{2,}|cov|[A-Za-z])|(\S)", re.S)


class Unknown(Exception):
    pass


def to_mathml(tex):
    tokens = [m.groups() for m in TOKEN.finditer(tex)]
    # \text{...} keeps its spaces, so take those out first
    texts = re.findall(r"\\text\{([^{}]*)\}", tex)
    if texts:
        parts = re.split(r"\\text\{[^{}]*\}", tex)
        tokens = []
        for i, part in enumerate(parts):
            tokens += [m.groups() for m in TOKEN.finditer(part)]
            if i < len(texts):
                tokens.append(("text", texts[i], None, None))
    pos = 0

    def peek():
        return tokens[pos] if pos < len(tokens) else (None,) * 4

    def row(items):
        return items[0] if len(items) == 1 else "<mrow>" + "".join(items) + "</mrow>"

    def atom():
        nonlocal pos
        if pos >= len(tokens):
            raise Unknown("the end of the formula")
        cmd, num, word, char = tokens[pos]
        pos += 1
        if cmd == "text":
            return f"<mtext>{html.escape(num)}</mtext>"
        if cmd == "frac":
            top = atom()
            return f"<mfrac>{top}{atom()}</mfrac>"
        if cmd == "sqrt":
            return f"<msqrt>{atom()}</msqrt>"
        if cmd in ACCENTS:
            return f'<mover accent="true">{atom()}<mo stretchy="false">{ACCENTS[cmd]}</mo></mover>'
        if cmd in FONTS:
            return f'<mstyle style="{FONTS[cmd]}">{atom()}</mstyle>'
        if cmd in SPACES:
            return f'<mspace width="{SPACES[cmd]}"></mspace>'
        if cmd in SYMBOLS:
            tag, c = SYMBOLS[cmd]
            return f"<{tag}>{c}</{tag}>"
        if cmd:
            raise Unknown("\\" + cmd)
        if num:
            return f"<mn>{num}</mn>"
        if word:
            return f"<mi>{word}</mi>"
        if char == "{":
            items = group("}")
            pos += 1
            return row(items) if items else "<mrow></mrow>"
        if char in "}^_&":
            raise Unknown(char)
        if char in "()[]|":
            return f'<mo stretchy="false">{char}</mo>'
        return f"<mo>{html.escape('−' if char == '-' else char)}</mo>"

    def group(end):
        """Everything up to the closing brace (or the end), with subscripts and superscripts."""
        nonlocal pos
        items = []
        while pos < len(tokens) and (end is None or peek()[3] != end):
            base = atom()
            sub = sup = None
            while peek()[3] in ("_", "^"):
                mark = peek()[3]
                pos += 1
                if mark == "_":
                    sub = atom()
                else:
                    sup = atom()
            under = base == "<mo>∑</mo>" or base == "<mo>∏</mo>"
            if sub and sup:
                tag = "munderover" if under else "msubsup"
                base = f"<{tag}>{base}{sub}{sup}</{tag}>"
            elif sub:
                tag = "munder" if under else "msub"
                base = f"<{tag}>{base}{sub}</{tag}>"
            elif sup:
                base = f"<msup>{base}{sup}</msup>"
            items.append(base)
        if end and pos >= len(tokens):
            raise Unknown("a missing " + end)
        return items

    body = "".join(group(None))
    return f'<math display="block"><mrow>{body}</mrow></math>'


def render(md):
    """Replace each $$...$$ in a slide's markdown, except inside code blocks."""
    def formula(m):
        try:
            return f'\n\n<div class="math">{to_mathml(m.group(1))}</div>\n\n'
        except Unknown as e:
            print(f"nb2pages: formula left as it is, because texmath.py doesn't know {e}: {' '.join(m.group(1).split())}")
            return m.group(0)
    parts = re.split(r"(^```.*?^```[^\n]*$)", md, flags=re.S | re.M)
    return "".join(p if i % 2 else re.sub(r"(?<![`\\])\$\$(?!`)(.+?)\$\$", formula, p, flags=re.S) for i, p in enumerate(parts))

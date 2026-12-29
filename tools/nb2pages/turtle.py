"""Turtle graphics for the lecture pages.

Python's own turtle module draws in a desktop window (tkinter), which a browser doesn't have.
This one has the same commands, and sends each step to the page, which draws it (turtle.js).
It covers what beginners use. Not here: undo, polygons as shapes, and programs that react to
keys or mouse clicks.

runner.js puts this file where "import turtle" finds it, and calls _finish() before a program waits or ends.
"""
import json as _json
import math as _math
import re as _re
import sys as _sys
import time as _time

import js as _js


class TurtleGraphicsError(Exception):
    pass


# ---- sending the steps to the page ------------------------------------------------

_ops = []
_fresh = True       # nothing has been drawn on the page's canvas yet
_last = 0.0         # when the steps were last sent
_drawn = 0.0        # when the page will have finished drawing them (it animates in real time)


def _hidden():      # earlier cells that a page runs first don't show their output
    return getattr(_sys, "_nb2_silent", False)


def _send(op, seconds=0.0):
    global _fresh, _drawn
    if _hidden():
        _fresh = True
        return
    if _fresh:
        _fresh = False
        _ops.append(["init", _screen._w, _screen._h, _screen._bg])
        for t in _screen._turtles:
            _ops.append(t._state())
    _ops.append(op)
    now = _time.monotonic()
    _drawn = max(_drawn, now) + seconds + 0.00002
    if now - _last > 0.05 or len(_ops) > 500:
        _flush()
        # Don't get far ahead of the picture, so that print() and the drawing stay together
        # and a program that never ends doesn't fill up the page.
        ahead = _drawn - now
        if ahead > 0.5:
            _sleep(ahead - 0.3)


def _flush():
    global _last
    _last = _time.monotonic()
    if _ops:
        _js.nb2_turtle(_json.dumps(_ops))
        _ops.clear()


def _finish():
    """Send everything, and wait until the page has drawn it."""
    _flush()
    ahead = _drawn - _time.monotonic()
    if ahead > 0 and not _hidden():
        _sleep(ahead)


_sleep = getattr(_time.sleep, "_nb2_original", _time.sleep)


# ---- colors -------------------------------------------------------------------------

_NAMES = set("""aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet
brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan
darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred
darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue
dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray
green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen
lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink
lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen
linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue
mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy
oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip
peachpuff peru pink plum powderblue purple red rosybrown royalblue saddlebrown salmon sandybrown seagreen
seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato
turquoise violet wheat white whitesmoke yellow yellowgreen""".split())


def _color(args):
    """A color as the page wants it, from "red", "#ff0000", (1, 0, 0) or 1, 0, 0."""
    c = args[0] if len(args) == 1 else args
    if isinstance(c, str):
        if _re.fullmatch(r"#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})", c):
            return c
        name = c.replace(" ", "").lower()
        if name in _NAMES:
            return name
        raise TurtleGraphicsError(f"bad color string: {c}")
    try:
        r, g, b = c
        rgb = [round(255.0 * x / _screen._mode) for x in (r, g, b)]
    except (TypeError, ValueError):
        raise TurtleGraphicsError(f"bad color arguments: {c}") from None
    if not all(0 <= x <= 255 for x in rgb):
        raise TurtleGraphicsError(f"bad color sequence: {c}")
    return "#%02x%02x%02x" % tuple(rgb)


def _shown(c):
    """What pencolor() and the like return: a name, or numbers if it was given as numbers."""
    if not c.startswith("#"):
        return c
    if len(c) == 4:
        c = "#" + "".join(x * 2 for x in c[1:])
    rgb = [int(c[i:i + 2], 16) for i in (1, 3, 5)]
    return tuple(rgb) if _screen._mode == 255 else tuple(x / 255 for x in rgb)


class Vec2D(tuple):
    """A position: (x, y)"""
    def __new__(cls, x, y):
        return tuple.__new__(cls, (x, y))

    def __add__(self, other):
        return Vec2D(self[0] + other[0], self[1] + other[1])

    def __sub__(self, other):
        return Vec2D(self[0] - other[0], self[1] - other[1])

    def __mul__(self, other):
        if isinstance(other, Vec2D):
            return self[0] * other[0] + self[1] * other[1]
        return Vec2D(self[0] * other, self[1] * other)

    def __rmul__(self, other):
        return Vec2D(self[0] * other, self[1] * other)

    def __neg__(self):
        return Vec2D(-self[0], -self[1])

    def __abs__(self):
        return _math.hypot(*self)

    def __repr__(self):
        return "(%.2f,%.2f)" % self


# ---- the screen -----------------------------------------------------------------------

_SHAPES = ["arrow", "blank", "circle", "classic", "square", "triangle", "turtle"]


class _Screen:
    def __init__(self):
        self._w, self._h, self._bg = 600, 450, "white"
        self._mode = 1.0
        self._tracer = 1
        self._turtles = []

    def setup(self, width=600, height=450, startx=None, starty=None):
        # A fraction means a share of the screen, as in the desktop version.
        self._w = round(width * 800 if isinstance(width, float) and width <= 1 else width)
        self._h = round(height * 600 if isinstance(height, float) and height <= 1 else height)
        _send(["size", self._w, self._h])

    def screensize(self, canvwidth=None, canvheight=None, bg=None):
        if bg is not None:
            self.bgcolor(bg)
        if canvwidth is None and canvheight is None:
            return self._w, self._h
        self.setup(canvwidth or self._w, canvheight or self._h)

    def bgcolor(self, *args):
        if not args:
            return _shown(self._bg)
        self._bg = _color(args)
        _send(["bg", self._bg])

    def colormode(self, cmode=None):
        if cmode is None:
            return self._mode
        if cmode in (1, 255):
            self._mode = 255 if cmode == 255 else 1.0

    def tracer(self, n=None, delay=None):
        if n is None:
            return self._tracer
        self._tracer = int(n)
        _send(["tracer", self._tracer])

    def update(self):
        _send(["update"], 1 / 60)

    def delay(self, delay=None):
        return 10 if delay is None else None

    def clear(self):
        global _default
        for t in self._turtles:
            t._gone = True
        self._turtles.clear()
        _default = None
        self._bg = "white"
        self._tracer = 1
        _send(["clearall"])

    clearscreen = clear

    def reset(self):
        for t in list(self._turtles):
            t.reset()

    resetscreen = reset

    def turtles(self):
        return list(self._turtles)

    def window_width(self):
        return self._w

    def window_height(self):
        return self._h

    def getshapes(self):
        return list(_SHAPES)

    def textinput(self, title, prompt):
        return input(f"{prompt} ")

    def numinput(self, title, prompt, default=None, minval=None, maxval=None):
        while True:
            s = input(f"{prompt} ")
            if not s and default is not None:
                return float(default)
            try:
                n = float(s)
            except ValueError:
                print("Not a number, please try again.")
                continue
            if minval is not None and n < minval:
                print(f"The smallest allowed value is {minval}.")
            elif maxval is not None and n > maxval:
                print(f"The largest allowed value is {maxval}.")
            else:
                return n

    # On your own computer these name the window, or keep it open. Here there is no window.
    def title(self, titlestring):
        pass

    def mainloop(self):
        pass

    def exitonclick(self):
        pass

    def bye(self):
        pass

    done = mainloop


def _events(name):
    def f(*args, **kwargs):
        raise TurtleGraphicsError(f"{name}() doesn't work on this site: a program here can't react to keys, "
                                  "clicks or timers. Run it with Python on your own computer.")
    f.__name__ = name
    return f


for _n in ("onkey", "onkeypress", "onkeyrelease", "onclick", "onscreenclick", "ontimer", "listen"):
    setattr(_Screen, _n, _events(_n))

_screen = _Screen()


def Screen():
    return _screen


# ---- turtles ----------------------------------------------------------------------------

_SPEEDS = {"fastest": 0, "fast": 10, "normal": 6, "slow": 3, "slowest": 1}
_count = 0


class RawTurtle:
    def __init__(self, shape="classic", undobuffersize=None, visible=True):
        global _count
        _count += 1
        self._id = _count
        self._gone = False
        self._shape = self._check_shape(shape)
        self._defaults(visible)
        _screen._turtles.append(self)
        _send(self._state())

    def _defaults(self, visible=True):
        self._x = self._y = self._h = 0.0
        self._down, self._visible = True, visible
        self._pen, self._fill = "black", "black"
        self._width, self._speed = 1, 3
        self._sx, self._sy, self._outline = 1.0, 1.0, 1
        self._path = None

    def _state(self):
        return ["state", self._id, self._x, self._y, self._h, self._pen, self._fill, self._shape,
                self._sx, self._sy, self._outline, int(self._visible)]

    def _changed(self):
        if not self._gone:
            _send(self._state())

    def _rate(self):
        """Pixels per second; 0 draws at once. turtle.js turns the turtle 1.5 degrees for every pixel."""
        return 0 if self._speed == 0 or not _screen._tracer else 90 * self._speed ** 1.25

    # -- moving --
    def _go(self, x, y):
        x, y = float(x), float(y)
        rate = self._rate()
        if not self._gone:
            _send(["move", self._id, self._x, self._y, x, y, self._pen if self._down else None, self._width, rate],
                  _math.hypot(x - self._x, y - self._y) / rate if rate else 0)
        self._x, self._y = x, y
        if self._path is not None:
            self._path.append((x, y))

    def _turn(self, angle):
        rate = self._rate()
        if not self._gone:
            _send(["turn", self._id, self._h, angle, rate], abs(angle) / (1.5 * rate) if rate else 0)
        self._h = (self._h + angle) % 360.0

    def forward(self, distance):
        a = _math.radians(self._h)
        self._go(self._x + distance * _math.cos(a), self._y + distance * _math.sin(a))

    def back(self, distance):
        self.forward(-distance)

    def left(self, angle):
        self._turn(angle)

    def right(self, angle):
        self._turn(-angle)

    def goto(self, x, y=None):
        if y is None:
            x, y = x
        self._go(x, y)

    def teleport(self, x=None, y=None, *, fill_gap=False):
        down, self._down = self._down, False
        self._go(self._x if x is None else x, self._y if y is None else y)
        self._down = down

    def setx(self, x):
        self._go(x, self._y)

    def sety(self, y):
        self._go(self._x, y)

    def setheading(self, to_angle):
        self._turn((to_angle - self._h + 180) % 360 - 180)

    def home(self):
        self.goto(0, 0)
        self.setheading(0)

    def circle(self, radius, extent=None, steps=None):
        if extent is None:
            extent = 360.0
        if steps is None:
            steps = 1 + int(max(36, min(11 + abs(radius) / 2, 120)) * abs(extent) / 360)
        w = extent / steps
        side = 2.0 * radius * _math.sin(_math.radians(w / 2))
        if radius < 0:
            side, w = -side, -w
            side = abs(side) if extent >= 0 else -abs(side)
        self._turn(w / 2)
        for i in range(steps):
            self.forward(side)
            self._turn(w if i < steps - 1 else w / 2)

    def dot(self, size=None, *color):
        if isinstance(size, (str, tuple)):
            color, size = (size,) + color, None
        if size is None:
            size = max(self._width + 4, 2 * self._width)
        _send(["dot", self._id, self._x, self._y, size, _color(color) if color else self._pen])

    def stamp(self):
        global _count
        _count += 1
        _send(["stamp", self._id, _count])
        self.__dict__.setdefault("_stamps", []).append(_count)
        return _count

    def clearstamp(self, stampid):
        if stampid in self.__dict__.get("_stamps", []):
            self._stamps.remove(stampid)
            _send(["unstamp", self._id, stampid])

    def clearstamps(self, n=None):
        s = list(self.__dict__.get("_stamps", []))
        for i in s if n is None else s[:n] if n > 0 else s[n:] if n < 0 else []:
            self.clearstamp(i)

    def speed(self, speed=None):
        if speed is None:
            return self._speed
        speed = _SPEEDS.get(speed, speed)
        if isinstance(speed, str):
            raise TurtleGraphicsError(f"bad speed: {speed}")
        self._speed = round(speed) if 0.5 < speed < 10.5 else 0

    # -- where it is --
    def position(self):
        return Vec2D(self._x, self._y)

    def xcor(self):
        return self._x

    def ycor(self):
        return self._y

    def heading(self):
        return self._h

    @staticmethod
    def _point(x, y):
        if y is not None:
            return x, y
        return (x._x, x._y) if isinstance(x, RawTurtle) else x

    def distance(self, x, y=None):
        px, py = self._point(x, y)
        return _math.hypot(px - self._x, py - self._y)

    def towards(self, x, y=None):
        px, py = self._point(x, y)
        return round(_math.degrees(_math.atan2(py - self._y, px - self._x)), 10) % 360.0

    # -- pen and colors --
    def pendown(self):
        self._down = True

    def penup(self):
        self._down = False

    def isdown(self):
        return self._down

    def pensize(self, width=None):
        if width is None:
            return self._width
        self._width = width

    def pencolor(self, *args):
        if not args:
            return _shown(self._pen)
        self._pen = _color(args)
        self._changed()

    def fillcolor(self, *args):
        if not args:
            return _shown(self._fill)
        self._fill = _color(args)
        self._changed()

    def color(self, *args):
        if not args:
            return _shown(self._pen), _shown(self._fill)
        pen, fill = args if len(args) == 2 else (args, args)
        self._pen, self._fill = [_color(c if isinstance(c, tuple) and len(args) != 2 else (c,)) for c in (pen, fill)]
        self._changed()

    def filling(self):
        return self._path is not None

    def begin_fill(self):
        self._path = [(self._x, self._y)]
        _send(["beginfill", self._id])

    def end_fill(self):
        if self._path is not None:
            _send(["endfill", self._id, self._fill, self._path])
            self._path = None

    def write(self, arg, move=False, align="left", font=("Arial", 8, "normal")):
        if align.lower() not in ("left", "center", "right"):
            raise TurtleGraphicsError(f"bad align: {align}")
        family, size, style = (tuple(font) + ("Arial", 8, "normal")[len(font):])[:3]
        text = str(arg)
        _send(["write", self._id, self._x, self._y, text, self._pen, align.lower(), str(family), int(size), str(style)])
        if move:
            down, self._down = self._down, False
            share = {"left": 1, "center": 0.5, "right": 0}[align.lower()]
            self._go(self._x + share * 0.75 * int(size) * len(text), self._y)
            self._down = down

    # -- how it looks --
    @staticmethod
    def _check_shape(name):
        if name not in _SHAPES:
            raise TurtleGraphicsError(f"There is no shape named {name}. Choose from: {', '.join(_SHAPES)}")
        return name

    def shape(self, name=None):
        if name is None:
            return self._shape
        self._shape = self._check_shape(name)
        self._changed()

    def shapesize(self, stretch_wid=None, stretch_len=None, outline=None):
        if stretch_wid is None and stretch_len is None and outline is None:
            return self._sx, self._sy, self._outline
        if stretch_wid is not None:
            self._sx = stretch_wid
            self._sy = stretch_wid if stretch_len is None else stretch_len
        elif stretch_len is not None:
            self._sy = stretch_len
        if outline is not None:
            self._outline = outline
        self._changed()

    def showturtle(self):
        self._visible = True
        self._changed()

    def hideturtle(self):
        self._visible = False
        self._changed()

    def isvisible(self):
        return self._visible

    def clear(self):
        self._path = None
        _send(["clear", self._id])

    def reset(self):
        self.clear()
        self._defaults()
        self._changed()

    def clone(self):
        t = self.__class__(self._shape)
        keep = t._id
        t.__dict__.update(self.__dict__)
        t._id, t._path, t._stamps = keep, None, []
        t._changed()
        return t

    def getscreen(self):
        return _screen

    def getturtle(self):
        return self

    fd = forward
    bk = backward = back
    lt, rt = left, right
    setpos = setposition = goto
    seth = setheading
    pos = position
    pd = down = pendown
    pu = up = penup
    width = pensize
    turtlesize = shapesize
    st, ht = showturtle, hideturtle
    getpen = getturtle


for _n in ("onclick", "onrelease", "ondrag"):
    setattr(RawTurtle, _n, _events(_n))


class Turtle(RawTurtle):
    pass


Pen = Turtle
RawPen = RawTurtle

# ---- the same commands as plain functions: forward(100) moves an unnamed turtle ------------

_default = None


def _unnamed():
    global _default
    if _default is None:
        _default = Turtle()
    return _default


def _function(name, get):
    def f(*args, **kwargs):
        return getattr(get(), name)(*args, **kwargs)
    f.__name__ = f.__qualname__ = name
    f.__doc__ = getattr(RawTurtle if get is _unnamed else _Screen, name).__doc__
    return f


__all__ = ["Turtle", "RawTurtle", "Pen", "RawPen", "Screen", "Vec2D", "TurtleGraphicsError"]
for _cls, _get in ((_Screen, Screen), (RawTurtle, _unnamed)):
    for _n in dir(_cls):
        # clear() and reset() are the turtle's; the screen's are clearscreen() and resetscreen()
        if not _n.startswith("_") and not (_cls is _Screen and _n in ("clear", "reset", "onclick")):
            globals()[_n] = _function(_n, _get)
            __all__.append(_n)


def __getattr__(name):
    if name.startswith("_"):
        raise AttributeError(name)
    raise AttributeError(f"the turtle module on this site doesn't have {name!r}")

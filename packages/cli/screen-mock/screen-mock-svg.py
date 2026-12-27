import re
import sys
from xml.parsers import expat

SVG = "http://www.w3.org/2000/svg"
LOCAL = r"#[A-Za-z_][A-Za-z0-9_.-]*"
PAINT = rf"(?:[A-Za-z]+|#[0-9a-fA-F]{{3,8}}|rgba?\([\d.,% ]+\)|url\({LOCAL}\))"
SHAPES = frozenset("""
svg g defs title desc rect circle ellipse line polyline polygon path text tspan
linearGradient radialGradient stop clipPath
""".split())
GEOMETRY = frozenset("""
width height viewBox preserveAspectRatio x y x1 y1 x2 y2 cx cy r rx ry fx fy fr
transform gradientTransform clipPathUnits gradientUnits spreadMethod offset d points
stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray
stroke-dashoffset fill-rule clip-rule opacity fill-opacity stroke-opacity stop-opacity
font-size font-weight text-anchor dominant-baseline
""".split())


def check_static_svg(data):
    parser = expat.ParserCreate(encoding="UTF-8", namespace_separator="|")
    depth = count = 0

    def reject(*_args):
        raise ValueError("Unsupported SVG")

    def start(name, attrs):
        nonlocal depth, count
        depth += 1
        count += 1
        namespace, _, tag = name.partition("|")
        if (depth > 48 or count > 8192 or namespace != SVG or tag not in SHAPES
                or (depth == 1 and tag != "svg")):
            reject()
        for key, value in attrs.items():
            if key in {"fill", "stroke", "stop-color"} and re.fullmatch(PAINT, value, re.ASCII):
                continue
            if key == "clip-path" and re.fullmatch(rf"(?:none|url\({LOCAL}\))", value, re.ASCII):
                continue
            if key == "id" and re.fullmatch(LOCAL, f"#{value}", re.ASCII):
                continue
            if key in GEOMETRY and re.fullmatch(r"[-a-zA-Z0-9.,+%()\s]*", value, re.ASCII):
                continue
            reject()

    def end(_name):
        nonlocal depth
        depth -= 1

    def xml_declaration(version, encoding, _standalone):
        if version != "1.0" or (encoding is not None and encoding.lower() != "utf-8"):
            reject()

    parser.XmlDeclHandler = xml_declaration
    parser.StartElementHandler = start
    parser.EndElementHandler = end
    parser.StartDoctypeDeclHandler = reject
    parser.ExternalEntityRefHandler = reject
    parser.ProcessingInstructionHandler = reject
    parser.Parse(data.decode("utf-8"), True)


if __name__ == "__main__":
    limit = 2 * 1024 * 1024
    image = sys.stdin.buffer.read(limit + 1)
    if len(image) > limit:
        sys.exit(1)
    try:
        check_static_svg(image)
    except (expat.ExpatError, ValueError):
        sys.exit(1)

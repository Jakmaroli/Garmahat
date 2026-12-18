"""Print the rules parser's output for many notes as JSON, for scripts/parity.mjs.

Texts: every string literal passed to ai.parse_* / ai.rules_parse_* in backend/tests/test_ai.py,
plus a few extra notes. Usage: python3 -I scripts/parse_cases.py > /tmp/parse_cases.json
"""
import ast
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.join(HERE, "..", "..", "backend")
sys.path.insert(0, os.path.join(BACKEND, "src"))
os.environ.pop("BEDROCK_MODEL_ID", None)

import ai  # noqa: E402

texts = []
tree = ast.parse(open(os.path.join(BACKEND, "tests", "test_ai.py")).read())
for node in ast.walk(tree):
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr.startswith(
            ("parse_", "rules_parse_")):
        for arg in list(node.args) + [k.value for k in node.keywords if k.arg == "text"]:
            if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                texts.append(arg.value)
            elif isinstance(arg, ast.JoinedStr):
                continue
texts += [
    "urgently need 12 mens jackets size L, 2 dozen blankets and 15 girls sweaters age 8-10",
    "3 jackets L", "I have 2 hoodies XL and a shawl", "twenty five kambal, 10 swetar for kids 5-7",
    "need 40 pairs of socks for boys, no rush", "5 thermal inners for ladies size 42",
    "6 sweaters for babies 18 months", "SIZE M JACKETS 4", "ALL URGENT: 10 caps, 5 gloves",
    "1,200 blankets", "a coat and two scarves", "12 boys and girls sweaters", "sarees 10",
    "", "   ", "10 jackets 15 sweaters 20 shawls", "half a dozen thermal socks", "jumpers size xs x 3",
]
seen, out = set(), []
for t in texts:
    if t in seen:
        continue
    seen.add(t)
    out.append({"text": t, "needs": ai.rules_parse_needs(t), "donation": ai.rules_parse_donation(t)})
print(json.dumps(out))

"""本地检索特征、离线训练的排序权重与可选静态词向量。问题只在当次调用编码。"""
from array import array
from collections import Counter
from hashlib import sha256
from io import BytesIO
from math import hypot, isfinite, log
from pathlib import Path


def _unit(vector):
    norm = hypot(*vector)
    if not norm or not isfinite(norm):
        return None
    return array("f", (x / norm for x in vector))


class WordVectors:
    """读取 word2vec 文本格式的小型子集，不下载权重、不加载可执行序列化对象。"""

    def __init__(self, raw):
        lines = BytesIO(raw)
        count, dim = map(int, lines.readline(128).decode("utf-8-sig").split())
        if not (1 <= count <= 100_000 and 2 <= dim <= 1024 and count * dim <= 4_000_000):
            raise ValueError("向量表尺寸超限")
        self.words = {}
        for line in lines:
            if len(line) > 65536:
                raise ValueError("向量行长度超限")
            fields = line.decode("utf-8").split()
            if len(self.words) >= count or len(fields) != dim + 1:
                raise ValueError("向量表格式错误")
            word = fields[0].casefold()
            unit = _unit([float(x) for x in fields[1:]])
            if unit is None or len(word) > 64 or word in self.words:
                raise ValueError("无效或重复的词向量")
            self.words[word] = unit
        if len(self.words) != count:
            raise ValueError("向量表不完整")
        self.meta = {"tokens": count, "dimensions": dim, "sha256": sha256(raw).hexdigest()}

    def encode(self, terms):
        # Stable summation even when input is a set. Unknown words have no vote.
        known = [self.words[t] for t in sorted(set(terms)) if t in self.words]
        return _unit([sum(row) for row in zip(*known)]) if known else None


class SemanticIndex:
    def __init__(self, vectors, keys):
        self.vectors = vectors
        self.rows = [vectors.encode(row) for row in keys]

    def similarities(self, terms):
        query = self.vectors.encode(terms)
        if query is None:
            return {}
        return {i: sum(x * y for x, y in zip(query, row))
                for i, row in enumerate(self.rows) if row is not None}


def load(path, keys):
    """Only an explicit operator setting can opt in. Missing or bad files fail closed."""
    if not path or str(path).startswith(("\\\\", "//")):
        return None
    try:
        file = Path(path)
        if not file.is_absolute() or not file.is_file():
            return None
        limit = 32 * 1024 * 1024
        with file.open("rb") as handle:
            raw = handle.read(limit + 1)
        if len(raw) <= limit:
            return SemanticIndex(WordVectors(raw), keys)
    except (ValueError, OSError, OverflowError):
        pass
    return None


# Offline training and the live handbook use the same bounded features.
# Each coefficient is shared by all cards, with no ID or query-specific bias.
EVIDENCE_FEATURES = ("title_idf", "shared_chars", "rare_body")
EVIDENCE_WEIGHTS = (0.216572, 0.3045509, 0.1640271)
EVIDENCE_SCALE = 2.5


class EvidenceIndex:
    """Small, inspectable residual score alongside the lexical ranker."""

    def __init__(self, titles, bodies, tags, tokenizer):
        self.title_chars = [set(t) - set("的与和") for t in titles]
        self.titles = [set(tokenizer(t)) for t in titles]
        self.labels = [set(t).union(*aliases) for t, aliases in zip(titles, tags)]
        body_chars = [set(body) for body in bodies]
        count = Counter(ch for chars in body_chars for ch in chars)
        self.scarcity = {t: log((len(bodies) + 1) / (n + 1)) for t, n in count.items()}
        self.shared = [body & label for body, label in zip(body_chars, self.labels)]

    def features(self, i, chars, terms, body, idf):
        # Only unexpanded user terms contribute here. A synonym supplied
        # by a rule cannot count as independent support from the user.
        title = sum(idf[t] for t in sorted(terms & self.titles[i]))
        shared = sum(self.scarcity[ch] for ch in sorted(chars & self.shared[i]))
        uncommon = sum(idf[t] for t in sorted(terms & body) if idf[t] > 4.5)
        return min(3, title / 5), min(4, shared / 5), min(4, uncommon / 5)


def evidence_score(features, weights=EVIDENCE_WEIGHTS):
    return sum(a * b for a, b in zip(features, weights, strict=True))

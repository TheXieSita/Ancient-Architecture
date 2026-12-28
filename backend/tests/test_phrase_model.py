"""Run directly with Python. No application startup, secrets, services or databases."""
from concurrent.futures import ThreadPoolExecutor
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase, main, mock


BACKEND = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("lingling_phrase", BACKEND / "lingling_phrase.py")
model = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(model)


class PhraseIndexTests(TestCase):
    @classmethod
    def setUpClass(cls):
        data = json.loads((BACKEND / "data/lingling.v1.json").read_text(encoding="utf-8-sig"))
        cls.cards = [SimpleNamespace(**d) for d in data]
        cls.by_id = {d.id: d for d in cls.cards}
        cls.idx = model.PhraseIndex(cls.cards)

    def test_training_data_is_distinct_and_limited_to_public_intents(self):
        rows, background = model.load_examples()
        dynamic = {f"tingyu.action.{a}" for a in
                   ("protect", "survey", "roof", "timber_repair", "timber_replace", "wall")}
        dynamic.update(f"principle.k-{n}" for n in (9, 12, 16))
        self.assertEqual(set(rows), set(self.by_id) | dynamic)
        phrases = [q for v in rows.values() for q in v]
        self.assertTrue(all(len(v) == 5 for v in rows.values()))
        self.assertEqual(len(phrases), len(set(phrases)))
        self.assertFalse(set(phrases).intersection(background))
        self.assertTrue(background)
        self.assertEqual(set(self.idx.docs), set(self.by_id))
        self.assertAlmostEqual(sum(model.WEIGHTS), 1.0)

    def test_normal_speech_and_small_typos(self):
        for query, cid in (
            ("古代木头凸起和凹槽咬合叫什么", "hall.joinery"),
            ("木柱下边的那块石墩叫什么", "manual.base"),
            ("按什么标准给构件编郝", "manual.identify"),
            ("台阶栏杆竖着的石拄是什么", "manual.rail"),
            ("导入模型需要自包含 ＧＬＢ 格式吗", "manual.import"),
            ("这张图曝光过度要重拍么", "manual.capture_quality"),
            ("片头动画不小心跳过了如何再看", "settings.opening"),
        ):
            with self.subTest(query=query):
                ranked = self.idx.rank(query)
                self.assertEqual([item[0] for item in ranked], [cid])
                self.assertTrue(0 < ranked[0][1] <= 1)
                self.assertIs(self.idx.fuse([], query)[0], self.by_id[cid])

    def test_abstain_instead_of_inventing_scope(self):
        for query in ("", "？", "明天会下雨不", "照片", "怎么弄", "能不能", "下载哪个版本好",
                      "项目" * 300, "合成微积分考试卷", "手机账号密码修改", "samplex 模型导出",
                      "怎么查看瓦当跟滴水的区分"):
            with self.subTest(query=query):
                self.assertEqual(self.idx.rank(query), [])
                self.assertFalse(self.idx.explain(query)["accepted"])
                self.assertEqual(self.idx.fuse([], query), [])

    def test_guarded_directions_and_original_policy_are_preserved(self):
        for query in ("别把项目交给助手", "不想让 Agent 翻照片了", "不要撤销权限",
                      "刚才没同意放行", "只想让它看档案", "令牌有什么用", "帮我接管这一页",
                      "看这个报告能不能直接动工", "这根梁加固用几号钢筋", "老房子会倒塌吗"):
            with self.subTest(query=query):
                self.assertEqual(self.idx.rank(query), [])
                self.assertEqual(self.idx.fuse([], query), [])
        normal = "听雨轩揭顶怎么看梁架"
        for cid in model._PROTECTED:
            original = [self.by_id[cid]]
            self.assertEqual(self.idx.fuse(original, normal), original)
            self.assertEqual(self.idx.fuse(original, normal, limit=0), [])

    def test_elliptical_follow_up_only(self):
        previous = "听雨书院的初始工期和预算"
        self.assertTrue(self.idx.explain("那要多久呢", previous)["inherited"])
        self.assertEqual(self.idx.rank("那要多久呢", previous), self.idx.rank(previous))
        self.assertEqual(self.idx.rank("那在哪开", "允许助手接管本页"), [])
        query = "想知道榫卯怎么咬在一起的"
        self.assertFalse(self.idx.explain(query, previous)["inherited"])
        self.assertEqual(self.idx.rank(query, previous), self.idx.rank(query))

    def test_explanation_and_fusion_are_local(self):
        phrase = "听雨轩揭顶怎么看梁架"
        info = self.idx.explain(phrase)
        self.assertEqual(info["reason"], "supported")
        self.assertEqual(info["leaders"][0]["id"], "hall.layers")
        self.assertTrue(any("梁架" in term for term in info["leaders"][0]["evidence"]))
        self.assertNotIn(phrase, json.dumps(info, ensure_ascii=False))
        original = [self.by_id["manual.red"], self.by_id["hall.layers"], self.by_id["hall.roof"]]
        snapshot = list(original)
        fused = self.idx.fuse(original, phrase, limit=2)
        self.assertEqual(original, snapshot)
        self.assertEqual(fused, [original[1], original[0]])
        self.assertEqual(self.idx.fuse(original, phrase, limit=-1), [])

    def test_tiny_index_and_seed_free_control(self):
        small = [{"id": "mini", "title": "拓片留档", "text": "拓片整理后放入库房并留档"}, {}]
        with mock.patch.object(model, "load_examples", side_effect=AssertionError("data leak")):
            idx = model.PhraseIndex(small, examples={})
            self.assertEqual(idx.fuse([], "怎么保存拓片留档"), [small[0]])
            self.assertEqual(model.PhraseIndex([], examples={}).rank("活字印刷"), [])
            local = model.PhraseIndex(small, examples={"ghost": ["古建里的斗拱"]})
            self.assertEqual(local.rank("古建里的斗拱"), [])
        self.assertEqual(self.idx.rank("不存在的来历 zzzexample"), [])

    def test_background_and_concurrent_reads(self):
        _, negative = model.load_examples()
        self.assertTrue(any(self.idx.explain(q)["reason"] == "background" for q in negative))
        self.assertTrue(all(not self.idx.rank(q) for q in negative))
        texts = ["简单讲讲举折", "下载哪个版本好", "听雨轩揭顶怎么看梁架", "撤销权限"] * 8
        expected = [self.idx.rank(q) for q in texts]
        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(list(pool.map(self.idx.rank, texts)), expected)


if __name__ == "__main__":
    main()

"""Development examples for the single-passage veto. Run this file directly."""
from importlib.util import module_from_spec, spec_from_file_location
import json
from pathlib import Path
from types import SimpleNamespace
import unittest


# Import just the module under test. The package may initialise the application.
_ROOT = Path(__file__).resolve().parents[1]
_SPEC = spec_from_file_location("handbook_support", _ROOT / "handbook_support.py")
_MODULE = module_from_spec(_SPEC)
_SPEC.loader.exec_module(_MODULE)
allow = _MODULE.allow
_CARDS = {row["id"]: SimpleNamespace(**row) for row in
          json.loads((_ROOT / "data/lingling.v1.json").read_text(encoding="utf-8-sig"))}


def _card(text, *, key="fixture", title="开发用卡片", tags=""):
    return SimpleNamespace(id=key, title=title, text=text, tags=tags)


class SupportTests(unittest.TestCase):
    def check(self, card, *, yes=(), no=(), previous=""):
        passage = _CARDS[card] if isinstance(card, str) else card
        for expected, questions in ((True, yes), (False, no)):
            for query in questions:
                with self.subTest(card=passage.id, question=query, previous=previous):
                    self.assertIs(allow(query, previous, passage), expected)

    def test_filesize_resolution_and_counts_are_distinct(self):
        self.check("desk.upload",
                   yes=("单张照片最多允许多少兆？", "上传每张上限多少万像素", "能直接选静态 WebP 吗",
                        "１０ ＭｉＢ 的照片能传吗？", "图片导入有哪些格式限制", "按哪一步才会把照片发出去"),
                   no=("一次最多传几张图", "一次能传多少照片", "一次能上传 8 张照片吗",
                       "照片上传长边要求多少像素", "图片的宽高比有要求吗", "能上传 HEIF 吗",
                       "这照片要等几分钟才上传好", "照片一次传完要多少钱"))
        self.check("manual.import",
                   yes=("引入 GLB 最大几兆", "自包含是说不能引用外部贴图吗", "一次导入的文件上限多少 MiB"),
                   no=("模型最多几万个三角面", "支持 GLB 和 OBJ 一起导入么", "贴图分辨率上限是多少",
                       "模型只能有多少个材质", "能用独立的 glTF 文件吗", "导入要扣多少点数"))

    def test_format_is_specific_to_output(self):
        self.check("hall.export",
                   yes=("三维模型能导出什么格式", "想把当前视角存张图片", "下载 GLB 要点哪里"),
                   no=("截图默认保存成什么格式", "截图能存成 GLB 吗", "模型能导出为 .usdz 吗", "截图能存 4K 吗"))
        self.check("archive.report",
                   yes=("会勘记录支持导出为 Markdown 吗", "怎么打印 PDF", "报告有哪些导出格式"),
                   no=("会勘报告可以导出 .docx 吗", "报告 PDF 有多少页上限", "报告下载文件有多大"))
        self.check("manual.download", yes=("支持下载 blend 源文件吗",), no=("模型每个分片多少 MB",))

    def test_versions_and_platforms_are_bound_to_their_subjects(self):
        self.check("workshop.stack",
                   yes=("源码启动时 Python 最低需要什么版本", "Python 和 Node.js 版本要求",
                        "Windows 源码版要装哪个 Python 版本", "前端都使用了哪些技术"),
                   no=("源码运行需要哪个 Windows 版本", "FastAPI 最低版本", "能安装在 FreeBSD 吗"))
        self.check("workshop.client",
                   yes=("在哪里下载 Windows 客户端", "Android 客户端连不连后端", "电脑存档怎么找"),
                   no=("Windows 11 兼容吗", "安卓系统版本有要求吗", "苹果手机能下载吗",
                       "客户端要留多大硬盘空间", "最低需要几 GB 内存", "iOS 版呢", "客户端免费的吗"))
        self.check("manual.blender",
                   yes=("电脑装不了 Blender 会影响看展厅吗",),
                   no=("Blender 支持的最低版本", "Blender 要多高的电脑配置", "支持 Blender 4.4 吗"))

    def test_charge_warning_is_not_a_quote(self):
        self.check("desk.model",
                   yes=("三维生成会不会花钱", "做完预览怎么去建模", "三维生成会消耗额度吗"),
                   no=("三维服务每次多少钱", "建模一般得等多久", "三维任务能在两分钟内完成吗",
                       "一单能耗费多少额度", "按月还是按次收费", "建模要 200 元吗", "计费方式是什么"))
        self.check("tingyu.start",
                   yes=("听雨书院开局有多少钱和多少天", "只看方案会扣费吗"),
                   no=("书院应急金到底要留多少钱", "听雨书院修缮队每小时多少钱"))
        self.check(_card("演示操作费用为 800 元，耗时 3 天。"),
                   yes=("这个操作得花多少钱", "这一步占几天", "这步需要多少钱和多长时间"),
                   no=("这一步最多能传几张图片", "每个文件最大几兆", "支持什么格式"))

    def test_timeout_and_privacy(self):
        self.check("manual.ack",
                   yes=("排队后怎么看操作是否成功", "超时之后怎么确认结果"),
                   no=("页面多长时间不响应会离线", "具体多少秒算超时"))
        self.check("manual.grant",
                   yes=("每份授权覆盖几张原图", "怎么设置助手能访问多长时间"),
                   no=("授权最多多少天", "令牌有效期多久", "有效期一般多长"))
        self.check("lingling.privacy",
                   yes=("问答最多带几条聊天记录", "我跟你聊天会把原图发出去吗"),
                   no=("本地会话保留多久", "每次问答能输入多少个字", "每次最多发送多少张照片"))

    def test_observation_limits_and_specialist_details(self):
        self.check("manual.scale",
                   yes=("只看照片能算出多少米吗", "参照物和柱子一定要在同一个平面上吗"),
                   no=("测量距离误差上限多少厘米", "仪器需要什么型号", "测绘资质有要求吗"))
        self.check("manual.bays",
                   yes=("建模宽度是总宽度吗", "输入时单位米还是厘米"),
                   no=("开间上限是多少", "总宽能填多少米", "开间数的取值范围是什么", "总宽能填 4.5 米吗"))
        self.check("manual.reuse", yes=("老房子换功能应该留意什么",), no=("古迹改建需要哪种许可证",))
        self.check("manual.halo", yes=("叠晕的色带宽度要记吗",), no=("叠晕的标准色号是什么",))
        self.check("manual.capture_quality",
                   yes=("选区曝光不足在哪里检查", "对焦分低能说明病害吗"),
                   no=("质量分的及格阈值是多少", "自检准确率有多少"))

    def test_display_numbers_and_article_numbers(self):
        self.check("settings.weather",
                   yes=("天气最高可以选几帧", "天气默认帧率是多少", "天气能调 120 FPS 吗"),
                   no=("天气特效需要多少 GB 显存", "天气上限是多少万像素"))
        self.check("settings.scenery", yes=("背景图能调到 4K 吗",), no=("背景图最多能传几张",))
        self.check("manual.maintain", yes=("宪章第四条讲什么",), no=("维护最少间隔多少天",))
        self.check("manual.pixel", yes=("SHA256 和裁剪位置有什么关系",), no=("像素框最少几像素",))

    def test_elliptical_question_cannot_discard_the_new_constraint(self):
        self.check("desk.upload", previous="我想上传一张照片",
                   yes=("那多大呢", "那最多多少万像素", "格式呢"),
                   no=("那一次最多几张", "那要等多久呀", "那 HEIC 行不行"))
        self.check("desk.upload", previous="一次上传几张照片", no=("那上限呢？",))
        self.check("manual.blender", previous="这个软件兼容哪个 Blender 版本", no=("那最低呢？",))
        self.check("desk.upload", previous="Blender 最低版本是什么", yes=("换个话题，上传照片可以用 PNG 吗",))
        self.check("desk.model", previous="建模一单费用", no=("那具体多少呢",))

    def test_counterfactual_only_body_can_add_evidence(self):
        weak = _card("可查看报告。", title="PDF 导出限制和 8 MiB 文件", tags="导出PDF 文件上限 价格 2元 文件格式")
        strong = _card("可以导出 PDF。单个文件不超过 8 MiB。费用为 2 元。")
        queries = ("支持导出 PDF 吗", "文件大小上限几兆", "导出一次多少钱")
        self.check(weak, no=queries)
        self.check(strong, yes=queries)
        self.check(_card("标注最多支持 4 个选区，文件不超过 1 MiB。"),
                   yes=("一张最多能建几个选区",), no=("同时可以开几个项目",))

    def test_new_names_and_new_evidence_work_without_an_id_table(self):
        positive = _card("查看器使用 Argo 2.6，可导出 NOVA。每小时费用为 13 元。")
        negative = _card("查看器采用 Argo，依赖 Delta 2.6，单次费用为 13 元。")
        requested = ("Argo 需要哪个版本", "支持导出 NOVA 吗", "每小时要多少钱")
        self.check(positive, yes=requested)
        self.check(negative, no=requested)
        self.check(positive, no=("ArgoPlus 需要哪个版本", "支持 NOVAplus 吗", "每月多少钱"))

    def test_protect_safety_and_withdrawal_and_leave_input_unchanged(self):
        self.check("desk.scope", yes=("承重上限多少斤", "危险房屋能进去吗", "施工规范怎么定"))
        self.check("manual.stop", yes=("助手控制这页好几分钟了，怎么让它停",))
        self.check("manual.revoke", yes=("撤销授权要等多久，我要收回它",))
        sample = _card("手册未给出具体时长。")
        before = vars(sample).copy()
        self.check(sample, no=("", "   ", "多" * 513, "要多久"), yes=("在哪里查看说明",))
        self.assertEqual(vars(sample), before)
        self.assertFalse(allow("在哪里查看说明", "", None))


if __name__ == "__main__":
    unittest.main()

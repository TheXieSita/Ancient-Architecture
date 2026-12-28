"""工作台可核验的操作说明。只收录随包功能，不读取运行中的照片、模型或配置。"""

from .lingling_knowledge import Passage


HOUSE_SOURCE = Passage(
    "gallery.house.source", "灰瓦屋的模型来源",
    "frontend/public/examples/gray-house-case.json · frontend/src/features/viewer/SampleViewer.tsx",
    "灰瓦屋是本地脚本生成的原创教学模型。来源档案没有指定某座真实建筑为原型，也没有输入照片或已确认的修复效果图。"
    "门窗、背面和装饰都是设计设定。档案明确注明不对应祈年殿，可在「模型说明」里展开「模型来源与版本档案」核对。", "",
)

HALL_SOURCE = Passage(
    "gallery.hall.source", "听雨轩的模型来源",
    "frontend/public/examples/song-hall-case.json · frontend/src/features/viewer/SampleViewer.tsx",
    "听雨轩是取意于宋式木构的原创教学设计。来源档案没有指定某座真实建筑为原型。"
    "尺寸、配色和陈设用于讲解，不能当作文物测绘资料。可在「模型说明」里展开「模型来源与版本档案」核对。", "",
)

HOUSE_VERSIONS = Passage(
    "gallery.house.versions", "切换灰瓦屋的示例版本",
    "frontend/src/features/viewer/SampleViewer.tsx · VERSIONS",
    "打开「三维展厅」，在「示例版本」里选择灰瓦屋。窄屏先展开「版本与精度」。"
    "灰瓦屋有 6 个版本，可切换原始版、细化版、旧版、展示版、庭院版和精修版，在同一机位对照。", "",
)

HOUSE_CONTROLS = Passage(
    "gallery.house.controls", "灰瓦屋的展厅操作范围",
    "frontend/src/features/viewer/ViewerPanel.tsx · viewerState.ts · SampleViewer.tsx",
    "灰瓦屋可在「示例版本」里切换版本。当前展厅没有为灰瓦屋提供「模型精度」「显示热点」「定位构件」"
    "或分层研习里的「揭顶」「结构分解」「独看斗拱」。可以切换视角、保存截图或下载 GLB。", "",
)

EXHIBITS = Passage(
    "gallery.exhibits", "两个展厅示例的区别",
    "frontend/src/features/viewer/SampleViewer.tsx · ViewerPanel.tsx · viewerState.ts",
    "听雨轩是宋式书斋教学模型，可选模型精度、显示热点、定位构件，还能用「揭顶」「结构分解」或「独看斗拱」观察结构。"
    "灰瓦屋是原创庭院示例，可切换历史版本，在同一机位对照细节，没有上述分层和热点操作。两个示例都能保存视角截图、下载 GLB。", "",
)

OBSERVATIONS = Passage(
    "gallery.hall.observations", "听雨轩可定位的构件",
    "frontend/src/features/viewer/hall.ts · parts · ViewerPanel.tsx",
    "听雨轩可在「定位构件」中选择正脊、歇山屋顶、瓦当与滴水、飞檐、斗拱、梁架、朱漆立柱、柱础、门窗、听雨轩匾额、台基或庭院。"
    "也可以点「显示热点」，从模型上选择观察点。", "",
)

CAPTURE = Passage(
    "gallery.capture", "展厅视角截图的格式与底色",
    "frontend/src/features/viewer/useCameraControls.ts · capture() · ViewerPanel.tsx",
    "展厅的视角截图格式为 PNG，保存文件名为「建筑视角.png」。"
    "展开「截图与导出设置」，点「保存当前视角截图」。勾选「截图使用中性底色」会加上底色，取消勾选可保留透明背景。"
    "两种截图都导出为 PNG，界面没有 JPG 选项。", "",
)

CAMERA = Passage(
    "gallery.camera", "单独保存展厅视角参数",
    "frontend/src/features/viewer/ViewerPanel.tsx · saveJson · useCameraControls.ts",
    "在展厅展开「截图与导出设置」，点「保存视角参数」。导出格式为 JSON，文件名为「建筑视角参数.json」，"
    "包含相机轨道、目标点、视场角、曝光和截图背景等参数。要保存画面，请点「保存当前视角截图」导出 PNG 图片。", "",
)

MATCH = Passage(
    "desk.retake.position", "补拍后核对同一部位",
    "README.md · 核对位置 · frontend/src/features/desk/RetakeWorkspace.tsx · FollowupPanel.tsx",
    "我看不到照片，换角度后需要人工确认位置。在「照片会勘」为原选区「请求补图」，保存请求后「选择补充照片」，点「展开比对」。"
    "可用「按前图找位」试填候选，或点「用两张原片校准」后「试填参考位」。试填只移动补图框，可重画，不会提交。"
    "放大两处裁剪，核对相邻构件和边缘，再选「同一处」「不同处」或「无法确认」。", "",
)

RECEIPT = Passage(
    "desk.field.correction", "补正现场复拍记录",
    "frontend/src/features/desk/FieldReturn.tsx · FieldSheet.tsx · fieldRuntime.ts",
    "「核对现场复拍记录」只在本页读取无图 JSON，不能在核对页修改或回传记录。"
    "请拍摄人回到「现场复拍单」或保存的交接副本，对照原片补勾已拍项目、核对照片编号，重新点「导出无图 JSON」。"
    "收到新文件后，在对应报告或同版接收页点「读取复拍记录」重新核对。", "",
)

CARDS = Passage(
    "desk.observation.visibility", "恢复已清除的观察卡",
    "frontend/src/features/desk/DetailRegions.tsx · 局部观察卡",
    "要撤回清除操作，在「照片会勘」打开原来那张照片，到「局部观察卡」点「查看已清除」，找到对应卡片后点「恢复观察卡」。"
    "「清除此卡」和「清除全部」只会收起观察卡，原图和档案仍保留。", "",
)

# 供本地问答与引文校验共用。原有索引及其向量顺序不变。
PASSAGES = (HOUSE_SOURCE, HALL_SOURCE, HOUSE_VERSIONS, HOUSE_CONTROLS, EXHIBITS, OBSERVATIONS,
            CAPTURE, CAMERA, MATCH, RECEIPT, CARDS)

"""Shared schemas for the authenticated console and delegated tools."""
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from typing_extensions import TypedDict

ID = Annotated[str, Field(pattern=r"^[a-f0-9]{32}$")]
Scope = Literal["read", "photos", "tasks", "models", "advice", "workflows", "workbench"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True, allow_inf_nan=False)


class Draft(Strict):
    title: str = Field(min_length=1, max_length=100)
    kind: Literal["model", "survey", "review", "report", "advice"] = "model"
    agent: Literal["blender", "archivist", "codex", "mcp"] = "blender"
    assignee: ID | None = None
    component: Literal["hall", "dougong", "column", "import"] = "hall"
    width_m: float = Field(default=12, ge=0.2, le=50)
    bays: int = Field(default=3, ge=1, le=7)
    optimize: bool = True
    region: int | None = Field(default=None, ge=1, le=1000000)
    source: ID | None = None
    notes: str = Field(default="", max_length=1200)
    inspect: bool = True

    @model_validator(mode="after")
    def coherent(self):
        if (self.agent == "mcp") != bool(self.assignee):
            raise ValueError("仅外部委派需要指定项目授权")
        if self.component == "import" and self.agent in ("codex", "mcp"):
            raise ValueError("导入模型应使用本地建模")
        if (self.kind == "model") == (self.agent == "archivist"):
            raise ValueError("任务与执行方能力不匹配")
        if self.kind == "model" and self.component == "import" and not self.source:
            raise ValueError("请先导入 GLB 或选择已有版本")
        if self.kind == "advice" and self.component == "import":
            raise ValueError("修缮建议需指定厅堂、斗拱或立柱")
        if self.kind == "survey" and not self.region:
            raise ValueError("会勘需要选择照片选区")
        if self.kind != "model" and self.source:
            raise ValueError("仅建模任务可引用模型")
        return self


class Edit(Strict):
    draft: Draft
    expected_updated: float = Field(gt=0)


class Create(Strict):
    draft: Draft
    key: str = Field(min_length=8, max_length=100)
    run: bool = False


class Grant(Strict):
    label: str = Field(min_length=1, max_length=60)
    scopes: list[Scope] = Field(min_length=1, max_length=7)
    minutes: int = Field(ge=1, le=480)


class Decision(Strict):
    revision: int = Field(ge=0)


class Charge(Strict):
    amount: float = Field(ge=0, le=1000000)

    @model_validator(mode="after")
    def precision(self):
        if self.amount != round(self.amount, 4):
            raise ValueError("金额最多保留四位小数")
        return self

    currency: Literal["CNY", "USD"]


class Focus(Strict):
    section: Literal["workbench", "connections", "audit"]
    region: int | None = Field(default=None, ge=1)
    version: ID | None = None


Page = Literal["desk", "repair", "model", "archive", "case", "gallery", "tingyu"]
WorkbenchAction = Literal["focus_region", "show_report", "show_task", "show_version", "show_advice"]


class WorkbenchSession(Strict):
    session_id: ID


class WorkbenchPoll(WorkbenchSession):
    page: Page
    region: int | None = Field(ge=1)
    actions: list[WorkbenchAction] = Field(min_length=1, max_length=5)


class WorkbenchCommand(Strict):
    command_id: ID


class WorkbenchAck(WorkbenchSession):
    command_id: ID
    ok: bool


class WorkbenchControl(WorkbenchSession):
    action: WorkbenchAction
    region: int | None = Field(default=None, ge=1)
    task_id: ID | None = None
    version_id: ID | None = None

    @model_validator(mode="after")
    def target(self):
        required = {"focus_region": "region", "show_task": "task_id", "show_version": "version_id"}.get(self.action)
        provided = {key for key in ("region", "task_id", "version_id") if getattr(self, key) is not None}
        if provided != ({required} if required else set()):
            raise ValueError("需精确指定动作对应的目标")
        return self


class Pair(Strict):
    code: str = Field(max_length=100)


class Advice(Strict):
    text: str = Field(min_length=1, max_length=2000)
    uncertainty: str = Field(min_length=1, max_length=1000)


class Photo(Strict):
    region: int | None = Field(default=None, ge=1)


class AdviceDraft(Photo):
    component: Literal["hall", "dougong", "column"]


class TaskID(Strict):
    task_id: ID


class DraftChanges(TypedDict, total=False):
    """Missing fields are preserved. Explicit nulls and unknown fields are invalid."""
    title: Annotated[str, Field(min_length=1, max_length=100)]
    notes: Annotated[str, Field(max_length=1200)]
    component: Literal["hall", "dougong", "column"]
    width_m: Annotated[float, Field(ge=0.2, le=50)]
    bays: Annotated[int, Field(ge=1, le=7)]
    optimize: bool


class EditTaskDraft(TaskID):
    expected_updated: float = Field(gt=0)
    changes: DraftChanges

    @model_validator(mode="after")
    def nonempty(self):
        if not self.changes:
            raise ValueError("至少指定一项修改")
        return self


class Control(TaskID):
    action: Literal["run", "cancel", "pause", "resume"]


class Asset(Strict):
    version_id: ID
    file: Literal["glb", "blend", "preview", "report"]
    offset: int = Field(default=0, ge=0)


class ImportGLB(Strict):
    data: str = Field(min_length=16, max_length=32 * 1024 * 1024)

RGB = Annotated[list[Annotated[int, Field(ge=0, le=255)]], Field(min_length=3, max_length=3)]


Basis = Annotated[str, Field(min_length=1, max_length=300)]


class FormProposal(Strict):
    uncertainty: Basis = Field(description="指出照片看不清或需要现场测量的部分")

    def ratios(self) -> dict[str, float]:
        # Exclude external free text, IDs and even the requested component from the Blender job.
        return {k: v for k, v in self.model_dump().items() if k.endswith("_ratio")}


class HallForm(FormProposal):
    component: Literal["hall"]
    eave_ratio: float = Field(ge=.46, le=.64, description="山面出檐水平距离 / 单间柱距")
    eave_basis: Basis
    rise_ratio: float = Field(ge=.56, le=.74, description="屋面板瓦脊檐高差 / 单间柱距")
    rise_basis: Basis


class ColumnForm(FormProposal):
    component: Literal["column"]
    height_ratio: float = Field(ge=3.8, le=5.2, description="含柱础与承盘的总高 / 总宽")
    height_basis: Basis


class DougongForm(FormProposal):
    component: Literal["dougong"]
    depth_ratio: float = Field(ge=.85, le=1.2, description="斗拱总深 / 总宽")
    depth_basis: Basis


PlanForm = Annotated[HallForm | ColumnForm | DougongForm, Field(discriminator="component")]


class Plan(TaskID):
    palette: list[RGB] = Field(min_length=3, max_length=3)
    rationale: str = Field(min_length=1, max_length=500)
    form: PlanForm | None = Field(default=None, description="推测形制。构件须与工单一致，不能更改总宽或开间。")


class Build(Strict):
    palette: list[RGB] | None = Field(default=None, min_length=3, max_length=3)

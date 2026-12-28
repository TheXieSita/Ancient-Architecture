from .main import app, mount_frontend
from .jobs import register
from .provider_settings import router as settings_router
from .repair_preview import router as repair_router
app.include_router(settings_router)
app.include_router(repair_router)
from .settings import ModelTaskSettings
app.add_middleware(ModelTaskSettings)
from .http_boundary import workbench_guard
app.middleware("http")(workbench_guard)
register(app)
from .case_detail import router as case_router
app.include_router(case_router)
from .photo_project import router as photo_project_router
app.include_router(photo_project_router)
from .client_releases import router as client_router
app.include_router(client_router)
from .meshy_recovery import router as recovery_router
app.include_router(recovery_router)
from .archives import router as archives_router
app.include_router(archives_router)
from .lingling import router as lingling_router
app.include_router(lingling_router)
mount_frontend()

"""Prepare one new, isolated Playwright project using the backend follow-up fixture."""
import os
from pathlib import Path
import sys


def main():
    db = Path(os.environ["GAME_DB"])
    work = Path(__file__).resolve().parents[2] / "work"
    if (os.getenv("GUJIAN_E2E_ISOLATED") != "1" or not __debug__ or db.resolve() != db
            or not db.is_relative_to(work) or len(db.relative_to(work).parts) != 4
            or not db.relative_to(work).parts[0].startswith("ui-")
            or db.parts[-3:] != ("evidence", "work", "test-center.db")
            or os.environ.get("GUJIAN_ENV_FILE") != str(db.parents[1] / "home/empty.env")):
        sys.exit("只允许在本轮临时证据测试目录生成档案。")
    # Never modify an existing file. The browser service starts only after this process exits.
    db.touch(mode=0o600, exist_ok=False)
    import pytest
    from backend.tests.test_followup import make_case, build_targeted_history

    with pytest.MonkeyPatch.context() as patch:
        case = make_case(db, patch)
        try:
            photo = build_targeted_history(case, patch)
        finally:
            case[0].close()
    print(photo)


if __name__ == "__main__":
    main()

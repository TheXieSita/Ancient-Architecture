"""Only public repository fixtures and a fake model, never a live provider."""
import asyncio
import json
import pytest
from scripts import benchmark_vision as benchmark


def test_offline_saved_and_controlled():
    report = benchmark.offline()
    assert report["model_calls"] == 0 and report["checked"] == report["passed"] >= 25
    saved = [c for c in report["cases"] if c["origin"] == "saved_f1"]
    assert len(saved) == 2 and all(c["result"] == "拒绝" for c in saved)
    assert len(report["samples"]) == 8
    for row in report["samples"]:
        assert row["reference"] and row["provenance"] and len(row["photo"]) == len(row["crop"]) == 64
    assert report == benchmark.offline()


def test_live_requires_permission():
    with pytest.raises(SystemExit):
        benchmark.main(["--live"])


def test_fake_pair_has_hard_cap_and_known_denominators():
    class Fake:
        name = "fixture"
        async def describe_image(self, whole, prompt, *, label, crop_url, output_schema):
            case = json.loads(label)
            self.last_usage = {"total_tokens": 5}
            if "observer_opinion" in case:
                assert crop_url and case["observer_opinion"]["claims"][0]["id"] == "F1"
                return json.dumps(dict(evidence_ref=case["evidence_ref"], retake="无需",
                    checks=[dict(claim_id="F1", verdict="支持", basis="左边有一块灰色遮挡物。", correction="")]))
            return json.dumps(dict(evidence_ref=case["evidence_ref"], facts=["有灰块。" if crop_url else "金字"],
                                   hypotheses=[], limitations=[]))
    report = asyncio.run(benchmark.compare(Fake(), 5))
    assert report["paired_factual_ids"] == ["wide-mask"] and report["calls"] == 3
    result = report["summary"]
    assert result["direct"]["calls"] == 1 and result["review"]["calls"] == 2
    assert result["review"]["tokens"] == 10
    assert result["direct"]["unsupported_proxy"]["rate"] == 1
    assert result["review"]["unsupported_proxy"]["rate"] == 0


def test_review_schema_is_strict_and_distinguishes_bad_ref():
    claims = [{"id": "F1"}, {"id": "H1"}]
    first = dict(claim_id="F1", verdict="支持", basis="有灰线。", correction="")
    second = dict(claim_id="H1", verdict="修正", basis="线段不连续。", correction="两段。")
    valid = dict(evidence_ref="other", checks=[first, second], retake="无需")
    assert benchmark.structure(valid, True, claims)
    assert not benchmark.structure(dict(valid, retake="上屋顶"), True, claims)
    assert not benchmark.structure(dict(valid, extra=True), True, claims)
    for bad in [dict(first, claim_id="X0"), second, dict(first, verdict="随便"), dict(first, basis=" "),
                dict(first, correction="不应有内容"), dict(first, verdict="修正", correction=" ")]:
        assert not benchmark.structure(dict(valid, checks=[bad, second]), True, claims)


def test_no_auto_retries_or_false_success_when_provider_fails(monkeypatch, tmp_path):
    import os
    from backend import model
    before = os.environ.get("GAME_DB")
    calls = []

    class OfflineFailure:
        name = "fixture"
        base = "https://example.invalid"
        def __init__(self, *, vision):
            assert vision

        async def describe_image(self, *args, **kwargs):
            assert self.retry_connect is False
            calls.append(kwargs["label"])
            if len(calls) == 1:
                return "invalid"
            raise model.ModelError("fixture")

    monkeypatch.setattr(model, "HTTPModel", OfflineFailure)
    dest = tmp_path / "record.json"
    args = ["--live", "--approve-live", "--model", "fixture", "--endpoint", OfflineFailure.base,
            "--max-calls", "4", "--output", str(dest)]
    assert benchmark.main(args) == 1
    assert os.environ.get("GAME_DB") == before
    report = json.loads(dest.read_text("utf8"))
    assert not report["paired_factual_ids"] and report["calls"] == 2
    assert report["summary"]["direct"]["status"]["格式不符"] == 1
    assert report["summary"]["review"]["status"]["调用失败"] == 1
    assert report["summary"]["direct"]["paired_risk"]["rate"] is None
    with pytest.raises(SystemExit):
        benchmark.main(args)
    assert len(calls) == 2


def test_offline_replay_does_not_repair_historical_references(monkeypatch):
    from pathlib import Path
    original = Path.read_text

    def changed(file, *args, **kwargs):
        data = original(file, *args, **kwargs)
        if file.name == "retake-clear.json":
            archive = json.loads(data)
            archive["retake_calls"][0][1]["response"]["evidence_ref"] = "unmatched"
            return json.dumps(archive)
        return data

    monkeypatch.setattr(Path, "read_text", changed)
    with pytest.raises(ValueError, match="原始回复的四图引用"):
        benchmark.offline()


def test_no_live_access_to_local_only_or_unclassified_assets(monkeypatch):
    from backend.model import ModelError
    samples = benchmark.DATA["samples"]
    assert [s["id"] for s in samples if s["scope"] == "offline"] == ["jintang", "jintang-eave", "jintang-door", "qinian-finial"]
    monkeypatch.setitem(benchmark.DATA, "samples", [*samples, {"id": "unclassified"}])
    opened = []
    original = benchmark.sample

    def record(s):
        opened.append(s["id"])
        return original(s)

    class Fake:
        name = "fake"

        async def describe_image(self, *args, **kwargs):
            raise ModelError("fixture")

    monkeypatch.setattr(benchmark, "sample", record)
    result = asyncio.run(benchmark.compare(Fake(), 12))
    assert opened == ["wide-mask", "near", "near-blur", "flat"]
    assert result["calls"] == 8
    for row in result["results"]:
        if row["id"].startswith("jintang") or row["id"] in ("qinian-finial", "unclassified"):
            assert row["status"] == "仅限离线" and row["calls"] == [] and row["input"] is None
    assert result["summary"]["direct"]["status"]["仅限离线"] == 5


def test_modified_asset_fails_before_any_calls(monkeypatch):
    class Fake:
        name = "fixture"

        async def describe_image(self, *args, **kwargs):
            pytest.fail("样本须在首次请求前完成检查")

    monkeypatch.setitem(benchmark.DATA["samples"][2], "sha256", "0" * 64)
    with pytest.raises(ValueError, match="原图与公开样本清单不符"):
        asyncio.run(benchmark.compare(Fake(), 9))

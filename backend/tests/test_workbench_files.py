import asyncio
from pathlib import Path

from backend.workbench_files import WorkbenchFiles


def test_public_model_negotiation_and_range(tmp_path):
    name = 'examples/song-hall.glb'
    model = tmp_path / name
    model.parent.mkdir()
    model.write_bytes(b'original')
    files = WorkbenchFiles(directory=tmp_path)

    def get(path=name, encoding='gzip, br', **headers):
        fields = {'accept-encoding': encoding, **headers}
        scope = {'method': 'GET', 'type': 'http', 'path': '/' + path,
                 'headers': [(k.encode(), v.encode()) for k, v in fields.items()]}
        return asyncio.run(files.get_response(str(Path(path)), scope))

    assert Path(get().path) == model  # previous builds
    compressed = Path(str(model) + '.br')
    compressed.write_bytes(b'compressed-model')
    chosen = get()
    assert Path(chosen.path) == compressed
    assert chosen.headers['content-encoding'] == 'br'
    assert chosen.headers['content-type'] == 'model/gltf-binary'
    assert chosen.headers['vary'] == 'Accept-Encoding'
    assert get(**{'if-none-match': chosen.headers['etag']}).status_code == 304
    assert get('examples/song-hall.glb', 'gzip', **{'if-none-match': chosen.headers['etag']}).status_code == 200
    for request in (get(encoding='br;q=0, gzip'), get(encoding=''), get(encoding='x-br'),
                    get(range='bytes=0-3'), get(encoding='br;q=0.000')):
        assert Path(request.path) == model
        assert 'content-encoding' not in request.headers
        assert request.headers['vary'] == 'Accept-Encoding'
    (model.parent / 'other.glb').write_bytes(b'other')
    (model.parent / 'other.glb.br').write_bytes(b'unrelated')
    assert 'content-encoding' not in get('examples/other.glb').headers

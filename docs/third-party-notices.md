# 第三方许可与素材记录

听雨书院的建筑几何 SVG 为项目原创。案例回放内置两张祈年殿照片和各自的一张无损 PNG 裁剪。两份 JPEG 下载自来源页的原文件地址，仅更换本地文件名。校验摘要、归一化选区、像素框和文件对应关系见 `frontend/public/examples/qinian/record.json`。

| 随包文件 | 作者及授权 | 来源 |
| --- | --- | --- |
| wide.jpg、wide-crop.png | Fong Chen（Charlie fong），2010。作者释入公有领域，并说明在无法释入公有领域的法域允许无条件使用。 | [原图及授权说明](https://commons.wikimedia.org/wiki/File:Hall_of_Prayer_for_Good_Harvest.JPG) |
| near.jpg、near-crop.png | Gary Todd，2008。CC0 1.0。 | [原图及授权说明](https://commons.wikimedia.org/wiki/File:Beijing_Temple_of_Heaven_-_Flickr.jpg) · [CC0 条款](https://creativecommons.org/publicdomain/zero/1.0/) |

**只用于浏览器验收的照片**。楼阁和橙花取自 scikit-learn 的 china.jpg 和 flower.jpg。上游 README 列有两张照片的出处、署名及 CC BY 2.0。树枝遮挡照片由 Yinan Chen 发布并释入公有领域。这三张图的原始文件和法国角楼数据均未编入案例回放。[楼阁和花朵来源](https://raw.githubusercontent.com/scikit-learn/scikit-learn/main/sklearn/datasets/images/README.txt) · [枝叶遮挡照片来源](https://commons.wikimedia.org/wiki/File:Gfp-china-beijing-temple-through-the-trees.jpg)

以下运行时依赖的许可来自本地已安装包。

## lucide-react

ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.


## react

MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.


## react-dom

MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.


## 3D 查看器与示例

灰瓦屋 GLB 由项目脚本生成，采用原创墙体、屋顶和门窗几何。前端使用 @google/model-viewer 4.1.0 和 Three.js 0.172.0。三维序章直接使用同一版本的 Three.js、GLTFLoader 与 BufferGeometryUtils，建筑、程序纹理与镜头在本地生成。随构建发布的许可文本为 frontend/public/licenses/model-viewer.txt 与 frontend/public/licenses/three.txt。宏村照片仅用于本机验收，编辑替身对局部亮度做了变换。[上游照片许可](https://commons.wikimedia.org/wiki/File:Hongcun.jpg)

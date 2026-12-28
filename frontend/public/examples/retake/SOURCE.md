# 补拍验收回放素材

本目录保存同一建筑祈年殿的受控补拍测试。回放只读静态 JSON 与图片，不需要模型密钥或本机会话数据库。

- 远景：Fong Chen（Charlie fong），2010，作者释入公有领域。原件沿用 `../qinian/wide.jpg`。[原文件与许可](https://commons.wikimedia.org/wiki/File:Hall_of_Prayer_for_Good_Harvest.JPG)。本轮在像素矩形 (1245,392)-(1764,624) 覆盖不透明灰块，模拟不可见区域；这不是实拍遮挡物。
- 近景：Gary Todd，2008，CC0 1.0。原件沿用 `../qinian/near.jpg`。[原文件与许可](https://commons.wikimedia.org/wiki/File:Beijing_Temple_of_Heaven_-_Flickr.jpg)。清晰补图使用未改动原件；模糊补图使用 Pillow GaussianBlur(35) 加工。两张实拍年份不同，不能用于证明建筑没有发生变化。
- PNG 是服务端按各图自己的归一化框生成的真实裁剪及缩略图。文件名为内容 SHA-256 的前 20 位。JSON 记录原图完整标识、独立像素框及发送模型的四份图片摘要。
- `retake-clear.json` 保存初审、复核和清晰补图判断；`retake-blur.json` 继续保存模糊补图及后续失败请求。`retake_calls` 是实际请求上下文、模型名、耗时和原始结构化响应，不含密钥。

两组均使用本机 Qwen3-VL-2B 真实推理。它错误地沿用初图的灰块描述，未可靠利用新证据。保留原话与页面校注，不能将回放中的“支持”当成复核质量通过，也不能当成真实建筑病害。没有为此案例补造修复效果图或 3D 文件。

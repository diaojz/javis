# 视觉与交互参考笔记

只记录「学到什么、用在哪」，不收录影视截图。造型全部原创，影视资料只用来提炼节奏、层次和可读性。

读法说明：标 ● 的读过网页提取内容，标 ○ 的只看了搜索摘要，引用数字前应回原文核对。标「自定」的数值是本项目的起始值，不来自资料，需要在实际画面里调。

## 1. 弦面：琴身弧板

| 学到什么 | 用在哪 |
|---|---|
| 鲁特琴背由热弯薄肋逐条拼成，从中间一条开始，再向左右两侧加 ○ [Elisa Murray 访谈](https://rudolfsdiner.wordpress.com/issue-23-bend-december-2010/the-art-of-bending-wood-by-elisa-murray/) | 开场和复位从中线向两侧依次就位；拆解顺序相反，从最外侧开始 |
| 肋数随设计变化，有 15、21、41 条的例子 ○ [Schreiner 制琴笔记](https://schreinerlutesandguitars.blogspot.com/) | 约 40 条有实物依据，取 41 条（奇数，保留一条中线肋） |
| 肋间常夹 1～2 mm 的异色细条，主要为了对比 ○ [Lute building tools](https://musicinwood.com/category/home-page/workshop/lute-building-tools/) | 不填缝，留真实缝隙；内层墨青从缝里透出，代替异色细条 |

## 2. 弦面：陶瓷透光

| 学到什么 | 用在哪 |
|---|---|
| 瓷体变暗主要来自内部晶界散射，表面反射只有约 4% ○ [Holst Porzellan](https://holst-porcelain.com/knowledge/characteristics/transparency/) | 不做镜面高光；粗糙度偏高，亮度主要来自内部透光 |
| 透光随厚度明显下降 ○ [Light transmission through porcelain](https://www.researchgate.net/publication/6592787_Light_transmission_through_porcelain) | 肋做成中间厚、边缘薄；着色器用 `exp(-k * thickness)` 近似，边缘自然发亮，不靠描边 |
| 蓝光比红光更难透过 ○ [氧化锆专利](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/9649179) | 透射光略偏暖，反射光保持月白，冷暖差带出厚度感 |

## 3. 弦面：光圈

| 学到什么 | 用在哪 |
|---|---|
| 每片叶有两个销：一个固定作铰链，一个在转环的斜槽里滑动，转环一转所有叶片同时摆动 ○ [US5923913A](https://patents.google.com/patent/US5923913A/en)、[Neblette](https://collectiblend.com/Library/Photographic_Shutters_Neblette.php) | 叶片绕各自的边缘铰点转动，不做整体缩放；只用一个 `aperture` 值驱动全部叶片 |
| 常见叶片数 5～12 ○ 同上 | 取 9 片 |

四种状态的起始值（自定）：待机 `aperture` 0.45；聆听 0.9；思考 0.6 并缓慢旋转；说话 0.5 加上音量驱动的 ±0.2。

## 4. 潮汐三角洲

| 学到什么 | 用在哪 |
|---|---|
| 天然三角洲分叉角平均约 70°，理论值 72°，但单个分叉差异很大（26°～107°）；汇流与分流的角度相近 ○ [Coffey & Shaw 2017](https://agupubs.onlinelibrary.wiley.com/doi/10.1002/2017GL074873)、[作者科普](https://medium.com/@john.burnham.shaw/branching-angles-of-river-channels-are-similar-whether-they-join-or-split-554a9d45b236) | 支流汇合角以 70° 为中心、带离散；全部等角会显得假 |
| 同一分叉的两条支流宽度比约 1.7 ○ [Edmonds 2008](https://agupubs.onlinelibrary.wiley.com/doi/10.1029/2008WR006992) | 主次分明；线宽由真实的记忆数量决定，不随机 |
| 相对高程图以河面为零点，显示的是「高出河面多少」 ○ [Dan Coe](https://dancoecarto.com/creating-rems-in-qgis-the-idw-method) | 地形点按「离最近河道的高差」着色，河网自己显出来 |
| 色带用由亮到暗的单一渐变，避免色相突跳 ○ 同上；对数刻度把更多色阶留给低处 ○ [OpenTopography](https://opentopography.org/blog/new-package-automates-river-relative-elevation-model-rem-generation) | 地形只用人物 `--hue` 的单色渐变，按对数映射；珊瑚色只留给命中的记忆 |

### 数据约束（来自 `server/atlas.py`）

- `edges` 是相似度最近邻，每点最多向外取 2 条，**没有方向**。不能把光流画成「因果」或「时间先后」，只能表示「相关」。
- 汇流结构由真实归属推出：记忆点 → 所属 cluster → 地形河道，河宽取 cluster 的 `count`。
- 超过 2,500 段记忆时，只在抽样的 2,500 段之间连线；超过 12,000 段时，点本身也会抽样。因此命中的记忆可能不在图上，光流要退回到流向它所属的岛，或者明确提示未显示。
- 20,000 点压力测试必须直接给前端造数据；走后端只会得到约 10,000 点。

## 5. 体积感与纵深

| 学到什么 | 用在哪 |
|---|---|
| 半透明物体只看静止单眼画面分不清前后，需要运动 ○ [Perceptive Evaluation of Volume Rendering](https://inria.hal.science/inria-00176181/file/apgv07_final.pdf) | 待机时保留极慢的视角漂移；指针移动带来小幅视差。`prefers-reduced-motion` 下关闭，改靠遮挡和明暗区分前后 |
| 部分体积显示的弱点正是后方物体会透过前方 ○ [Volumetric 3D Display](https://www.coppjournal.org/journal/view.html?uid=1568) | 陶瓷肋写入深度，真实遮挡星点；只有光晕用加色混合 |

## 6. 影视界面的制作经验

| 学到什么 | 用在哪 |
|---|---|
| 内容先于好看；随机滚动的数字观众很快会察觉 ● [Peter Eszenyi](https://www.pushing-pixels.org/2017/05/04/the-art-and-craft-of-screen-graphics-interview-with-peter-eszenyi-of-territory-studio.html) | HUD 不放假数据，每个读数都来自接口 |
| 次要信息可以更粗糙、更模糊；信息可以退到边缘，需要时再回来 ● 同上 | 未命中的记忆退暗、退远，但不消失；关闭面板时退回来源处 |
| 3D 布局要考虑元素离镜头还是离操作者更近 ● 同上 | 固定三层：手部光标在前，弦面居中，三角洲在后 |
| 平面上显得杂乱的布局，放进立体空间会更通顺；最终在平面屏上看则要克制 ● [John Koltai](https://www.pushing-pixels.org/2014/02/12/the-craft-of-screen-graphics-and-movie-user-interfaces-interview-with-john-koltai.html) | 本项目在平面屏上看，细节密度按 2D 标准控制，现有刻度圈要减少 |

两篇访谈都没有给出动画时长或缓动，下面的节奏是自定：反馈 80～120 ms，状态切换 250～400 ms，拆解 900 ms（每条肋错开 12 ms），全部可中途反向。

## 7. 手势

| 学到什么 | 用在哪 |
|---|---|
| 1€ 滤波：慢时压抖动，快时减延迟。先把 `beta` 设 0，调低 `mincutoff` 直到静止不抖，再加大 `beta` 直到快速移动不拖 ○ [原论文](https://direction.bordeaux.inria.fr/~roussel/publications/2012-CHI-one-euro-filter.pdf)、[作者说明](https://github.com/casiez/OneEuroFilterArduino) | 每个关键点用真实时间戳滤波。`beta` 与坐标单位有关，论文的 0.007 不能直接用于 0～1 坐标，要重新调 |
| 捏合动作会把指针带偏，应在捏合完成前稳住指针 ○ [Meta 手势设计](https://developers.meta.com/vr/design/hands-ui-best-practices/) | 开始收拢时锁定当前目标，选中的是锁定目标，不是捏合瞬间的位置 |
| 丢失追踪时捏合会被强制释放，被抓物体怎么办要事先设计 ○ [Meta 最佳实践](https://developers.meta.com/horizon/design/hands-best-practices/) | 200 ms 内冻结；超时按「松手但不带惯性」处理，**不触发选中** |
| 在接近、聚焦、触发三个阶段都给反馈；手靠近识别边缘时淡出 ○ [Ultraleap 设计原则](https://docs.ultraleap.com/xr-guidelines/Getting%20started/design-principles.html) | 光标环随捏合程度收紧；手靠近画面边缘时骨架变淡，提前提示将要丢失 |

捏合阈值没有找到公开推荐值。起始值（自定，按手掌长度归一）：进入 0.28，退出 0.40；用回放序列和真人测试再调。

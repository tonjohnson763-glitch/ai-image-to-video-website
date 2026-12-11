-- AI 图生视频网站 D1 初始迁移
-- 数据库：ai-image-to-video-db（Cloudflare D1，binding DB）
-- 热门提示词来源：GitHub apimodels/muse-video-prompts，标题/分类 CC BY 4.0 署名 apimodels.app，
-- 提示词归原作者，商用前需核对原帖；author/source_url/poster_url 必须在 UI 展示。

CREATE TABLE IF NOT EXISTS generation_tasks (
  id TEXT PRIMARY KEY,
  prompt TEXT NOT NULL,
  duration INTEGER NOT NULL,
  aspect TEXT NOT NULL,
  mode TEXT NOT NULL,
  model TEXT,
  status TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  video_url TEXT,
  image_name TEXT,
  provider_task_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_created ON generation_tasks(created_at);

CREATE TABLE IF NOT EXISTS hot_prompts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rank INTEGER NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  prompt TEXT NOT NULL,
  tag TEXT,
  uses INTEGER NOT NULL DEFAULT 0,
  model_id TEXT,
  duration INTEGER,
  aspect TEXT,
  camera TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 已建的线上表没有作者/原帖/封面三列，补列（新库同样走这里，保证结构一致）
ALTER TABLE hot_prompts ADD COLUMN author TEXT;
ALTER TABLE hot_prompts ADD COLUMN source_url TEXT;
ALTER TABLE hot_prompts ADD COLUMN poster_url TEXT;
ALTER TABLE hot_prompts ADD COLUMN code TEXT;

-- 12 条热门提示词种子（uses 为递减演示值）
INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code) VALUES (1, '古风纱裙·复刻参考舞', '舞蹈', '人物身份、面容完全采用参考图片中的年轻女子（黑色长发，自然真实的面容和皮肤质感）。服装、场景、动作、运镜百分百复刻参考视频：

服装：半透明米白色纱质古风长裙，裙身绣有粉色花卉图案，宽大飘逸的纱袖，腰间系粉色丝带，脚穿白色高跟鞋；黑色长发盘成优雅发髻。整体得体优雅，无暴露。

场景：中式古典庭院，白色大理石栏杆和石柱，两侧是盛开的粉色梅花树，背景是传统建筑屋檐，阳光明媚，石板路干净整洁。

动作编排：
0-1秒：女子站在石板路中央，面向镜头，双臂微微张开，纱袖自然垂落。
1-2.5秒：缓步向镜头走来，右手轻抚耳边发丝，神态温柔。
2.5-4.5秒：双臂向两侧优雅展开，边走边舞，纱袖随动作飘动。
4.5-6.5秒：手臂做柔美的舞蹈动作，身体轻微转动，裙摆随风轻扬。
6.5-9秒：原地轻盈旋转一周，裙摆大幅飞扬，一条腿微微抬起，在旋转中收尾。

机位：正面机位为主，缓慢轻微推进，全程稳定流畅，无抖动。

不要字幕、不要水印、不要logo、不要特效转场。', 'GitHub热门', 9750, 'seedance-2.5', 10, '9:16', '', 1, '@7998l201', 'https://x.com/7998l201/status/2106730824448217177', 'https://pbs.twimg.com/amplify_video_thumb/2106730564250439680/img/iiXB65PXgctJN4qb.jpg', 'MV101');
INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code) VALUES (2, '衣帽间扭胯舞', '舞蹈', '人物：**
人物、发型、妆容、服装和配饰全部严格按照，保持脸部、身材比例和服装细节前后一致，不要改变造型。

**场景：**
场景是一间室内衣帽间或卧室角落。左侧是一扇灰绿色磨砂玻璃移门；右侧是一组从地面到天花板的玻璃展示柜，内嵌暖白色灯带，柜子里整齐摆满毛绒公仔和玩偶。地面是浅灰色，空间干净明亮，有居家感。

**动作与镜头（10秒）：**
- 0–3.5秒：人物背对镜头站在展示柜前，随着音乐节奏轻快地扭动身体、左右摆胯，一只手撩动长发。镜头固定，是中景。
- 3.5–4.5秒：人物顺着节奏利落地转身，侧身过渡，头发随动作甩起，转成正面面对镜头。这是一个"背影转身反差"的卡点瞬间。
- 4.5–8秒：人物正面站立，双手轻撩胸前的长发再往两侧拨开，微微歪头、眯眼甜笑，身体随节拍轻轻律动。
- 8–10秒：人物一只手抬到脸侧比出可爱手势，另一只手自然下垂，轻轻摇摆，对镜头露出俏皮的表情收尾。

**运镜：**
手机固定机位，竖屏拍摄，镜头高度在胸口附近，带一点广角透视，全程不推拉。人物大约是从头到大腿的中景，画面居中。

**风格：**
风格是抖音/小红书的变装卡点舞蹈短视频，手机原相机', 'GitHub热门', 9100, 'seedance-2.5', 10, '16:9', '', 1, '@beizhi606', 'https://x.com/beizhi606/status/2113450998194934049', 'https://pbs.twimg.com/amplify_video_thumb/2113450965714259968/img/Lp6mMhUSV38YkPR5.jpg', 'MV103');
INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code) VALUES (3, '珊瑚橙模特·影棚舞蹈', '舞蹈', '竖屏9:16，10秒，时尚舞蹈人像短片，一镜到底。

人物：年轻东方女性，长深棕色波浪长发，浅色皮肤，五官柔和精致；穿珊瑚橙色罗纹前襟纽扣吊带上衣、白色修身瑜伽裤、细小项链。灰色影棚纯色背景，柔和轮廓光。

动作编排（严格按以下时间轴复刻，舞蹈感强，动作幅度大、干脆利落）：
0-0.8秒：侧面视角，右腿高高抬起、膝盖弯曲（大腿抬至高位），左臂弯曲在身侧。
0.8-1.7秒：右腿向侧前方伸直至髋部高度，双臂向两侧展开。
1.7-2.5秒：转至侧/背视角，右腿向后伸直至髋部高度，身体扭转，右臂向后伸展。
2.5-3.3秒：转回正面，双臂上举张开，面带微笑，带有旋转感。
3.3-4.1秒：正面，双臂在胸前交叉（右臂在上），手扶对侧手臂。
4.1-5.0秒：正面，左手食指指向头顶方向，右手放在腰间。
5.0-5.8秒：正面，右手食指高高指向天空，左手叉腰，自信微笑。
5.8-6.6秒：正面，双臂自然下垂放松，身体轻微摇摆。
6.6-7.4秒：正面，双臂在身前交叉，手自然收拢。
7.4-8.3秒：正面，双手抬至胸前高度，手掌向上向外，呈展示手势。
8.3-9.1秒：正面，双臂微张自然下垂。
9.', 'GitHub热门', 8450, 'seedance-2.5', 10, '9:16', '', 1, '@7998l201', 'https://x.com/7998l201/status/2106227858750558701', 'https://pbs.twimg.com/amplify_video_thumb/2106226999408857088/img/oHvq6ozY_FXISdpJ.jpg', 'MV100');
INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code) VALUES (4, '白墙前卡点手势舞（真人实拍）', '舞蹈', '10秒，真人实拍，手机固定支架拍摄真实质感，明亮中性色调，9:16竖屏。全程固定机位不动仅轻微自然晃动，以中近景为主突出力度与表情，素色房间米白墙+深色木地板为固定背景贯穿全片。全程real-time实时1倍速，严禁升格慢放。明显数码噪点颗粒，手机ISO噪点，动作发力瞬间轻微动态模糊，长发甩动有真实拖影，画面边缘轻微广角畸变，自动曝光轻微漂移，移动端低码率压缩感，禁超清锐利禁电影级禁完美打光。
主角：亚洲女性，长黑直发，淡妆，神情自信有活力。白色修身高领短袖针织上衣自然衬托姣好身形与曲线感，白色低腰宽松直筒长裤，腰部自然露出，身姿挺拔，气质自信有魅力。全程强调与镜头的眼神对视，眼神有力自信有感染力。
0-1.3秒：开场卡点hook，女生身体微前倾，一手向镜头方向伸出有力指点，手部因快速发力有运动模糊，长发大幅甩动有拖影，与镜头直视眼神自信锐利，动作精准砸在鼓点上，固定机位中近景微晃；
1.3-2.6秒：双臂屈肘握拳举至头部两侧随重拍律动，上半身随节拍顿肩摆动，长发大幅甩动，正对镜头微笑眼神互动，背景不变；
2.6-3.9秒：双臂向斜上方展开、双手比手势卡点，身体舒展随节拍律动，长发飘散', 'GitHub热门', 7800, 'seedance-2.5', 10, '9:16', '', 1, '@li9292', 'https://x.com/li9292/status/2105706754474639671', 'https://pbs.twimg.com/amplify_video_thumb/2105706675432747009/img/Xw51-_2HwOSZ1K7p.jpg', 'MV099');
INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code) VALUES (5, '失败自拍感·逆向提示词', '自拍 / Vlog', '阶段一底图：请生成一张类似你自己用iPhone前置摄像头随手自拍的照片；没有明确主题，没有刻意构图，只是很普通，甚至有点失败的自拍照；略带运动模糊、光线不均，轻微曝光过度，角度微仰视略显尴尬，构图混乱。主体是一名身穿军绿色连帽卫衣的长发年轻男性，头发蓬乱遮住半只眼睛，坐在汽车副驾驶内，背景后座堆着杂物纸袋与咖啡杯。整体呈现一种“过于真实的随手一拍照”，就像是从口袋里拿出手机不小心按到的自拍。

阶段二图生视频（配上面那张底图）：以刚才这张图片为参考生成一段真实生活视频：还是同一个人、同一辆车、同一件绿卫衣，头发乱糟糟，手持镜头轻微晃来晃去，角度很随意。一开始半张脸对着镜头，略带羞涩地笑了一下，用手撩了下头发、往车窗外看了看，随后车子启动开走，真实街景从车窗边平滑滑过去，特别像随手打开前置摄像头录制的一段日常生活vlog。竖屏9:16，10秒，带真实车内环境原声与人声。', 'GitHub热门', 7150, 'seedance-2.5', 10, '9:16', '', 1, '@leaf_sanren', 'https://x.com/leaf_sanren/status/2116479544127300077', 'https://pbs.twimg.com/amplify_video_thumb/2116468567508217856/img/2oPUxlmkmJvSs--v.jpg', 'MV093');
INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code) VALUES (6, '珊瑚橙模特·影棚人像', '时尚人像', '竖屏9:16，10秒，时尚人像短片，一镜到底。

人物：年轻东方女性，长深棕色波浪长发，浅色皮肤，五官柔和精致，气质自然大方；穿珊瑚橙色罗纹前襟纽扣吊带上衣、白色牛仔超短裙、细小项链。深色纯色影棚背景，柔和轮廓光。

动作与运镜（复刻参考视频的编排，缓慢电影感）：
0-1.7秒：她侧面站立，一手扶胯，头部转向镜头。
1.7-3.3秒：镜头缓慢环绕到正面，她保持微笑，一手轻放腰间。
3.3-5秒：镜头靠近上半身，她头部微微倾斜，微笑，发丝轻动。
5-6.7秒：镜头降到略低角度，全身入镜，她身体微微转动，一手扶胯，姿态优雅。
6.7-8.3秒：她优雅地向身体侧方抬起一条腿（侧面角度），手臂自然舒展，充满模特感。
8.3-10秒：回到正面全身站姿，自信微笑，镜头轻微拉远定格收尾。

动作流畅自然，模特步态与姿态专业。

硬性限制：机位全程保持在腰部以上高度，绝不从下往上拍摄裙底角度；不走光、不暴露；人物始终穿着得体；不要水印，不要任何文字、字幕、Logo；不要镜头乱晃。
实际规格
720×1280 竖屏，10 秒，24fps，H.264 + AAC

参考：白板关节人偶视频（动作运镜）＋ 夏', 'GitHub热门', 6500, 'seedance-2.5', 10, '9:16', '', 1, '@7998l201', 'https://x.com/7998l201/status/2106020052424351846', 'https://pbs.twimg.com/amplify_video_thumb/2106019907884429312/img/qFU1xZmIFLBKpRNs.jpg', 'MV115');
INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code) VALUES (7, '商店街衣装切换（日文）', '转场 / 变装', '縦型・約10秒の動画。昼間の商店街（カフェ前）で、長い黒髪ウェーブの若い女性が、約0.77秒ごとにハードカットで衣装を切り替えていく着替え動画。全カットを通じて顔と髪型は本人のまま一切変えず、ウィッグや髪色の変更なし。変わるのは衣装とポーズだけ。セリフ・音声なし。BGMは歌なしの軽快なポップ調インストゥルメンタル。 衣装の順番（13ルック）：1. 巫女（白い羽織＋赤い袴）2. 赤ブレザー制服風（チェックのプリーツスカート）3. 龍柄の赤いチャイナドレス4. 青いセーラーメイド風（白エプロン＋黒ブーツ）5. 桜柄の着物6. 紺セーラー風（白トップ＋青スカート）7. 騎士の鎧（銀の鎧＋赤マント）8. 赤チェックのゴシックロリータ風9. 赤紫の魔法使い風ドレス10. 黒いゴシックロリータ風11. ピンクのプリンセスドレス12. 赤い軍服風ジャケット13. 緑のゴシックドレス 切り替え間隔は全カット均一。カットの前後に別衣装が混ざるモーフィングや色ブレはなし。各カット内では衣装・顔・髪が安定していること。', 'GitHub热门', 5850, 'seedance-2.5', 10, '9:16', '', 1, '@TarouKim10504', 'https://x.com/TarouKim10504/status/2117752544546222510', 'https://pbs.twimg.com/amplify_video_thumb/2117750672238301184/img/Fo1hhu3hOVSGBKvl.jpg', 'MV129');
INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code) VALUES (8, '海边回头', '男友 POV', '9:16竖屏短视频，720×1280分辨率，10秒时长，带现场环境音与人物对白音频，真人实拍质感。严格第一人称POV视角：镜头就是男朋友的眼睛，iPhone生活抓拍风格，自然手持轻微晃动，偶尔有生活化的失焦与随意的构图。女主角林晚棠以角色参考图为准：东方大美女，黑色长发，五官精致，皮肤白皙，温柔甜美气质，身材好。男朋友本人绝不入镜，只允许他的手或前臂偶尔出现在画面边缘。画面无字幕、无水印、无特效文字。剧情亲密暧昧但得体，不越线、不露骨、不刻意暴露。场景：海边日落，沙滩。她穿着白色长裙，提着裙摆在前面跑，突然回头喊："快点呀！"裙摆被海风扬起，长发飞舞，笑容比落日还耀眼。海浪声，唯美到失语。高光：她回头那一瞬——白裙、海风、落日。', 'GitHub热门', 5200, 'seedance-2.5', 10, '9:16', '', 1, '@7998l201', 'https://x.com/7998l201/status/2107341007495037314', 'https://pbs.twimg.com/amplify_video_thumb/2107340791198969856/img/YyehTRi5Thcqm2qW.jpg', 'MV055');
INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code) VALUES (9, '天台晚风', '男友 POV', '9:16竖屏短视频，720×1280分辨率，10秒时长，带现场环境音与人物对白音频，真人实拍质感。严格第一人称POV视角：镜头就是男朋友的眼睛，iPhone生活抓拍风格，自然手持轻微晃动，偶尔有生活化的失焦与随意的构图。女主角林晚棠以角色参考图为准：东方大美女，黑色长发，五官精致，皮肤白皙，温柔甜美气质，身材好。男朋友本人绝不入镜，只允许他的手或前臂偶尔出现在画面边缘。画面无字幕、无水印、无特效文字。剧情亲密暧昧但得体，不越线、不露骨、不刻意暴露。场景：天台看日落，风很大，城市远景。她的长发被风吹得飞扬，她把头靠向镜头方向（男友肩头），镜头微微下倾。她轻声说："以后每个日落都一起看，好不好？"风声，温柔安静。高光：落日余晖里她发丝飞舞的剪影。', 'GitHub热门', 4550, 'seedance-2.5', 10, '9:16', '', 1, '@7998l201', 'https://x.com/7998l201/status/2107296871043744175', 'https://pbs.twimg.com/amplify_video_thumb/2107296646283575297/img/8Emq_2wyf644OleL.jpg', 'MV052');
INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code) VALUES (10, '古风甜宠·秋千（续集 3）', '古风 / 历史', '只参考两张人物角色图的脸部、发型、五官形象（图1=女主·林晚棠角色图，图2=男主·顾承砚角色图），人物身份、脸型、五官、发型、气质必须与角色图严格一致，锁定形象；身材、服装按本集提示词执行。生成一段10秒短视频。

国产古风甜宠影视剧质感。写实古风电影摄影，暖白自然光，低饱和粉绿电影调色，细腻胶片颗粒，浅景深，真实皮肤与布料质感。男主阳光帅气、爱笑；女主白里透红、娇俏灵动。

女主·林晚棠：浅粉襦裙。男主·顾承砚：天青常服，阳光开朗。

春日庭院，桃花树下秋千，花瓣纷飞。

0.0–3.0s：女主坐秋千，男主在身后推，秋千越荡越高，裙摆飞扬，花瓣纷飞。3.0–6.5s：女主笑声洒满庭院，男主稳稳护着，喊抓紧。6.5–10.0s：女主回头，逆光中男主笑脸灿烂，比桃花还好看。定格在逆光相视的美好。

脸部严格锁定角色图，禁换脸；秋千摆动幅度合理，禁飞出秋千；禁第三人；禁手指异常肢体变形；禁表情跳变；禁字幕水印UI；禁动漫感塑料皮过强HDR。', 'GitHub热门', 3900, 'seedance-2.5', 10, '9:16', '', 1, '@7998l201', 'https://x.com/7998l201/status/2107093715059700140', 'https://pbs.twimg.com/amplify_video_thumb/2107093650132140032/img/LWdL8eMkr4SQChZk.jpg', 'MV141');
INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code) VALUES (11, '梵高星月夜油画动态', '奇幻 / 动画 CG', '梵高《星月夜》油画风格，厚涂笔触清晰可见，笔触随画面流动，钴蓝与群青为主色调，铬黄星光与暖黄窗灯点缀，漩涡状夜空，后印象派，画布质感，电影级光影', 'GitHub热门', 3250, 'seedance-2.5', 10, '9:16', '', 1, '@voidJan', 'https://x.com/voidJan/status/2108198418728595864', 'https://pbs.twimg.com/amplify_video_thumb/2108196805137883138/img/EASTDVjoMDJbn0cf.jpg', 'MV152');
INSERT INTO hot_prompts (rank,title,category,prompt,tag,uses,model_id,duration,aspect,camera,enabled,author,source_url,poster_url,code) VALUES (12, '西北高原牧民赶羊', '纪实 / 风光', '西北高山牧羊人赶羊：西北高山高原下的砂石公路，远处是覆着薄雪的连绵荒凉山脉与阴沉天色。大群羊群在道路上向前密集奔涌，踩踏扬起大片逆光灰尘烟雾。一位身穿厚重陈旧藏袍、头裹棉巾的饱经风霜的老年牧民，骑着老式红色摩托车在羊群右侧随行驱赶，车后座捆绑着厚重行囊，右侧有一辆蓝色老旧小货车缓缓同行。低角度侧面横移跟拍镜头，伴随羊群与摩托车匀速前进。现场自然硬光与逆光烟尘交织，压低饱和度的粗粝电影胶片色调。16:9横屏，5-10秒，一镜到底不切镜头，去ai味，保持时代真实感与纪录片触感。', 'GitHub热门', 2600, 'seedance-2.5', 10, '16:9', '', 1, '@leaf_sanren', 'https://x.com/leaf_sanren/status/2115780679669858611', 'https://pbs.twimg.com/amplify_video_thumb/2115779867879108609/img/T9Y4DAPoTw-ehh5Q.jpg', 'MV170');

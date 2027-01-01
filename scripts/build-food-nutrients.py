"""Generate the tiny offline reference from the official USDA SR Legacy CSV ZIP.
Usage: python scripts/build-food-nutrients.py /path/to/FoodData_Central_sr_legacy_food_csv_2018-04.zip
No network calls, no personal data. Source: https://fdc.nal.usda.gov/download-datasets/
"""
from pathlib import Path
from zipfile import ZipFile
from io import TextIOWrapper
import csv, json, sys
# Explicitly chosen reference foods and preparation states; aliases are lookup
# suggestions, not assertions about how a user actually prepared their meal.
FOODS = """170379|西兰花（生）|生、可食部|西兰花
169967|西兰花（水煮）|水煮、沥水、无盐|西兰花,水煮西兰花
170390|小白菜（生）|生|小白菜,青菜
170391|小白菜（水煮）|水煮、沥水、无盐|小白菜
169979|大白菜（生）|生|大白菜,白菜
169975|卷心菜（生）|生|卷心菜,包菜,甘蓝
168462|菠菜（生）|生|菠菜
168463|菠菜（水煮）|水煮、沥水、无盐|菠菜
169986|花菜（生）|生|花菜,菜花
170393|胡萝卜（生）|生|胡萝卜
170394|胡萝卜（水煮）|水煮、沥水、无盐|胡萝卜
168409|黄瓜（生）|生、带皮|黄瓜
170457|番茄（生）|生|番茄,西红柿
170050|番茄（熟）|煮熟|番茄,西红柿
169228|茄子（生）|生|茄子
169229|茄子（水煮）|水煮、沥水、无盐|茄子
169291|西葫芦（生）|生、带皮|西葫芦
169249|生菜（生）|生、绿叶生菜|生菜
169988|芹菜（生）|生|芹菜,西芹
170000|洋葱（生）|生|洋葱
170427|青椒（生）|生、绿色甜椒|青椒
170108|红甜椒（生）|生|彩椒,红椒
169251|白蘑菇（生）|生|蘑菇,白蘑菇
169242|香菇（生）|生|香菇
168437|香菇（熟）|煮熟、无盐|香菇
168448|南瓜（生）|生|南瓜
168449|南瓜（水煮）|水煮、沥水、无盐|南瓜
169961|四季豆（生）|生|四季豆,豆角
169141|四季豆（水煮）|水煮、沥水、无盐|四季豆,豆角
168932|米饭（短粒白米）|煮熟、未强化|米饭,白米饭,熟米饭
168931|白米（生）|短粒白米、未强化、干重|生米,白米,大米
169704|糙米饭|长粒糙米、煮熟|糙米饭
169703|糙米（生）|长粒糙米、干重|糙米
169705|燕麦|原始燕麦、干重|燕麦,麦片
168871|小米（熟）|煮熟、非稀粥|煮熟小米
168914|米粉（熟）|煮熟|米粉,米线
169742|米粉（干）|干重|干米粉
168928|意大利面（熟）|煮熟、未强化、无添加盐|意大利面
168906|荞麦面（干）|日式荞麦面、干重|干荞麦面
168907|荞麦面（熟）|日式荞麦面、煮熟|荞麦面
172684|黑麦面包|普通黑麦面包、成品|黑麦面包
172688|全麦面包|商业全麦面包、成品|全麦面包
169999|甜玉米（水煮）|黄色甜玉米、水煮、无盐|玉米,甜玉米
170440|土豆（水煮）|去皮、水煮、无盐|土豆,马铃薯
168484|红薯（水煮）|去皮、水煮|红薯
170072|山药（熟）|煮熟或烤熟、无盐，USDA yam参考|山药
168153|猕猴桃（绿心）|生|猕猴桃,奇异果
168211|猕猴桃（金果）|生|金果,金奇异果
173044|芭乐|普通番石榴、生|芭乐,番石榴
171688|苹果|生、带皮|苹果
173944|香蕉|生|香蕉
169118|梨|生|梨,梨子
169097|橙子|生|橙子
169105|橘子|生|橘子,桔子
174683|葡萄|生、红或绿葡萄|葡萄
167762|草莓|生|草莓
171711|蓝莓|生|蓝莓
167765|西瓜|生|西瓜
169910|芒果|生|芒果
169124|菠萝|生|菠萝,凤梨
171705|牛油果|生|牛油果
171477|鸡胸肉（熟）|去皮肉、烤熟|鸡胸肉
172388|鸡腿肉（熟）|去皮肉、烤熟|鸡腿肉,鸡腿
168250|猪里脊（熟）|瘦肉、烤熟|里脊,猪里脊
170641|牛里脊（熟）|瘦肉、烤熟|牛里脊,牛排
172411|鸭肉（熟）|肉、烤熟|鸭肉
175179|虾（生）|虾肉、生|虾仁,虾,大虾
175180|虾（熟）|虾肉、煮熟|虾仁,虾,大虾
175167|三文鱼（生）|大西洋养殖鲑鱼、生|三文鱼,鲑鱼
175168|三文鱼（熟）|大西洋养殖鲑鱼、干热烹调|三文鱼,鲑鱼
171955|鳕鱼（生）|大西洋鳕鱼、生|鳕鱼
171956|鳕鱼（熟）|大西洋鳕鱼、干热烹调|鳕鱼
171287|鸡蛋（生）|全蛋、生|鸡蛋,生鸡蛋
173424|水煮蛋|全蛋、煮熟|鸡蛋,水煮蛋,煮蛋
173423|煎蛋|全蛋、煎熟|煎蛋,荷包蛋
172217|牛奶（全脂）|液态奶、3.25%乳脂、未强化|牛奶,全脂奶,纯奶,鲜奶
173432|牛奶（脱脂）|液态奶、脱脂、未强化|脱脂奶,脱脂牛奶
172205|牛奶（低脂）|液态奶、2%乳脂、未强化|低脂奶,低脂牛奶
171284|原味酸奶（全脂）|全脂奶制|酸奶,原味酸奶
170886|原味酸奶（低脂）|低脂|酸奶,低脂酸奶
170894|希腊酸奶（脱脂）|原味、脱脂|希腊酸奶
173414|切达奶酪|成品|切达奶酪
172475|北豆腐参考|硬豆腐、硫酸钙凝固、生|豆腐,北豆腐
172449|嫩豆腐参考|软豆腐、硫酸钙和氯化镁凝固|豆腐,嫩豆腐
174271|黄豆（熟）|成熟黄豆、水煮、无盐|黄豆
174257|绿豆（熟）|成熟绿豆、水煮、无盐|绿豆
175194|红腰豆（熟）|成熟红腰豆、水煮、无盐|红腰豆
173757|鹰嘴豆（熟）|成熟鹰嘴豆、水煮、无盐|鹰嘴豆
168411|毛豆（熟）|冷冻毛豆、已烹调|毛豆
170420|鲜豌豆（熟）|绿色豌豆、水煮、无盐|豌豆
175215|豆奶（无糖强化）|无糖、强化钙和维生素|无糖豆奶
170567|杏仁|普通杏仁、未经调味|杏仁
170187|核桃|英国核桃、未调味|核桃
170162|腰果|生|腰果
170184|开心果|生|开心果
173806|花生（烘烤）|干烘烤、无盐|花生
170557|南瓜籽仁（烘烤）|烘烤、无盐|南瓜籽
169414|亚麻籽|完整籽|亚麻籽
171413|橄榄油|烹调或沙拉用油|橄榄油
"""
# IDs are fixed to the public SR Legacy data. Missing fields remain null.
NUTRIENTS = ["1008","1003","1004","1005","1079","1087","1089","1093","1162","1106","1114"]
if len(sys.argv)!=2:
    raise SystemExit(__doc__)
root=Path(__file__).resolve().parents[1]
with ZipFile(sys.argv[1]) as archive:
    def read(name):
        path=next(p for p in archive.namelist() if p.endswith("/"+name))
        return csv.DictReader(TextIOWrapper(archive.open(path),encoding="utf-8-sig"))
    specs=[line.split("|") for line in FOODS.strip().splitlines()]
    assert len({s[0] for s in specs})==len(specs)
    ids={s[0] for s in specs}
    desc={r["fdc_id"]:r["description"] for r in read("food.csv") if r["fdc_id"] in ids}
    assert set(desc)==ids
    values={key:{} for key in ids}
    for r in read("food_nutrient.csv"):
        fid=r["fdc_id"];nut=r["nutrient_id"]
        if fid in ids and nut in NUTRIENTS and r["amount"]!="":
            assert nut not in values[fid],(fid,nut)
            value=float(r["amount"])
            assert value>=0
            values[fid][nut]=int(value) if value.is_integer() else value
    data=[]
    for fid,name,state,aliases in specs:
        nums=[values[fid].get(n) for n in NUTRIENTS]
        assert all(v is not None for v in nums[:4]), (fid,name)
        data.append([name,state,aliases.split(","),int(fid),desc[fid],*nums])
output='"use strict";\n// Generated from USDA FoodData Central SR Legacy (April 2018), CC0.\n// Rebuild with scripts/build-food-nutrients.py and the official archive.\nmodule.exports = '+json.dumps(data,ensure_ascii=False,separators=(",",":"))+';\n'
(root/"features/records/food-nutrition-data.js").write_text(output,encoding="utf-8")
print(f"{len(data)} foods, {len(output.encode('utf-8'))} bytes")

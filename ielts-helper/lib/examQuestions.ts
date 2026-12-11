/**
 * 模擬考題庫
 *
 * Task 1：依六類常見圖表（多年／兩年／無時間變化／Map／Diagram／Mixed）自行編寫，
 *   數據皆為虛構，並寫成文字表格，讓沒有圖檔也能完整作答與批改。
 * Task 2：公開版僅收錄 6 題自行撰寫的範例題目（見下方說明）。
 */

export type Task1Type =
  | "多年趨勢"
  | "兩年比較"
  | "無時間變化"
  | "Map"
  | "Diagram"
  | "Mixed";

export interface Task1Question {
  id: string;
  type: Task1Type;
  /** 題目指令（標準 IELTS 用語） */
  prompt: string;
  /** 文字化的圖表數據，讓考生不需看圖也能作答 */
  data: string;
}

export type Task2Type =
  | "Agree / Disagree"
  | "Discuss Both Views"
  | "Advantages vs Disadvantages"
  | "Positive or Negative"
  | "Causes & Solutions";

export interface Task2Question {
  id: string;
  type: Task2Type;
  question: string;
  /** 題目來源，顯示於題目卡 */
  source: string;
}

export const TASK1_INSTRUCTION =
  "You should spend about 20 minutes on this task. Summarise the information by selecting and reporting the main features, and make comparisons where relevant. Write at least 150 words.";

export const TASK2_INSTRUCTION =
  "You should spend about 40 minutes on this task. Give reasons for your answer and include any relevant examples from your own knowledge or experience. Write at least 250 words.";

export const TASK1_QUESTIONS: Task1Question[] = [
  {
    id: "t1-01",
    type: "多年趨勢",
    prompt:
      "The line graph below shows the number of international students enrolled at three universities in Australia between 2005 and 2025.",
    data: `單位：人

年份      University A    University B    University C
2005        4,200           1,800           6,500
2010        5,600           2,400           6,100
2015        8,900           4,700           5,400
2020        7,100           6,900           4,800
2025       12,300          10,500           4,200`,
  },
  {
    id: "t1-02",
    type: "多年趨勢",
    prompt:
      "The bar chart below shows the average household spending on four categories in the UK from 1990 to 2020.",
    data: `單位：英鎊／週

類別            1990    2000    2010    2020
Housing          78     112     165     238
Food             65      71      79      92
Transport        42      58      74      69
Leisure          23      39      56      81`,
  },
  {
    id: "t1-03",
    type: "多年趨勢",
    prompt:
      "The line graph below shows the amount of waste recycled, sent to landfill and incinerated in one city between 2000 and 2024.",
    data: `單位：萬噸

年份      Recycled    Landfill    Incinerated
2000        12          68            9
2006        21          59           12
2012        34          44           16
2018        48          28           19
2024        61          15           21`,
  },
  {
    id: "t1-04",
    type: "兩年比較",
    prompt:
      "The charts below compare how people in one country travelled to work in 2005 and in 2025.",
    data: `單位：百分比（%）

交通方式          2005     2025
Private car        58       34
Public transport   22       31
Cycling             6       18
Walking             9       12
Working from home   5        5`,
  },
  {
    id: "t1-05",
    type: "兩年比較",
    prompt:
      "The two pie charts below show the sources of electricity generated in one country in 2010 and 2024.",
    data: `單位：百分比（%）

能源來源        2010     2024
Coal             52       18
Natural gas      24       27
Nuclear          14       11
Wind              6       25
Solar             2       15
Hydro             2        4`,
  },
  {
    id: "t1-06",
    type: "兩年比較",
    prompt:
      "The table below compares the population structure of two cities in 2000 and 2025.",
    data: `單位：百分比（%）

年齡層        City X 2000   City X 2025   City Y 2000   City Y 2025
0-14             24            16             31            22
15-64            66            62             63            68
65+              10            22              6            10`,
  },
  {
    id: "t1-07",
    type: "無時間變化",
    prompt:
      "The pie chart below shows the reasons why adults in one country decided to take a further education course.",
    data: `單位：百分比（%）

原因                                    比例
To improve career prospects              38
Interest in the subject                  24
To gain a formal qualification           16
Employer required it                     12
To meet new people                        7
Other                                     3`,
  },
  {
    id: "t1-08",
    type: "無時間變化",
    prompt:
      "The bar chart below shows the average weekly hours spent on five activities by men and women in one country.",
    data: `單位：小時／週

活動                    Men     Women
Paid work               38.5     29.2
Housework                6.1     14.8
Childcare                4.3      9.6
Leisure                 21.7     16.4
Sleep                   49.0     50.3`,
  },
  {
    id: "t1-09",
    type: "無時間變化",
    prompt:
      "The table below shows visitor numbers and average spending at four tourist attractions in one region last year.",
    data: `景點              訪客人數（萬人）   平均消費（英鎊）   國際旅客占比（%）
National Museum        182              14                 38
Castle Park            147              22                 25
Science Centre          96              31                 19
Botanical Garden        63              11                 12`,
  },
  {
    id: "t1-10",
    type: "Map",
    prompt:
      "The maps below show the changes that took place in a coastal village called Seaton between 1990 and 2025.",
    data: `1990 年：
  - 村莊中央有一條主要道路 (Main Road) 由北向南貫穿
  - 道路西側為農田 (farmland) 與少數住宅 (houses)
  - 道路東側為沙灘 (beach)，沙灘北端有一座小漁港 (fishing port)
  - 村莊南端有一間小學 (primary school)

2025 年：
  - 農田全數改建為住宅區 (housing estate) 與一座超市 (supermarket)
  - 漁港擴建為遊艇碼頭 (marina)，並新增停車場 (car park)
  - 沙灘南段新建濱海步道 (seafront promenade) 與數間餐廳 (restaurants)
  - 小學擴建為中小學合併校區 (school complex)
  - 主要道路拓寬為雙線道，並在北端新增環形交叉路口 (roundabout)`,
  },
  {
    id: "t1-11",
    type: "Map",
    prompt:
      "The maps below show a university campus as it is now and a proposal for how it will look in 2030.",
    data: `現況：
  - 校園入口位於西側，入口旁為停車場 (car park)
  - 中央為圖書館 (library)，北側為兩棟教學樓 (teaching blocks)
  - 東側為運動場 (sports field)，南側為學生宿舍 (halls of residence)
  - 校園內道路供車輛通行

2030 年規劃：
  - 停車場移至校園外圍東南角，原址改建為綠地廣場 (green plaza)
  - 圖書館擴建，並新增一棟研究中心 (research centre) 於其北側
  - 運動場縮減一半，騰出空間興建體育館 (sports hall)
  - 校內道路改為行人徒步區 (pedestrian zone)，僅保留一條服務道路
  - 南側新增兩棟宿舍，宿舍區西側增設學生活動中心 (student hub)`,
  },
  {
    id: "t1-12",
    type: "Diagram",
    prompt:
      "The diagram below shows the process by which recycled paper is produced.",
    data: `流程步驟：
  1. Collection：廢紙由住家與辦公室回收，送往回收廠
  2. Sorting：人工與機器分揀，去除塑膠、金屬等雜質
  3. Pulping：廢紙與水、化學藥劑混合攪碎，形成紙漿 (pulp)
  4. Screening：紙漿通過濾網，濾除殘餘雜質
  5. De-inking：以浮選法 (flotation) 去除油墨
  6. Refining & bleaching：精煉並視需要漂白
  7. Sheet forming：紙漿均勻鋪在輸送網帶上脫水
  8. Pressing & drying：加壓滾筒脫水後高溫烘乾
  9. Rolling：成品捲成紙捲，送往加工廠裁切包裝`,
  },
  {
    id: "t1-13",
    type: "Diagram",
    prompt:
      "The diagram below shows a system that collects and treats rainwater for household use in a small town.",
    data: `流程步驟：
  1. 雨水落在屋頂 (roof)，經由排水槽 (gutter) 收集
  2. 經第一道濾網 (leaf filter) 濾除樹葉與粗大雜質
  3. 流入地下儲水槽 (underground storage tank)，容量約 20,000 公升
  4. 以泵浦 (pump) 抽出，送入沉澱槽 (settling tank) 靜置沉澱
  5. 通過砂濾層 (sand filter) 去除懸浮微粒
  6. 經紫外線消毒 (UV treatment) 殺菌
  7. 分流：飲用水送入住家管線；非飲用水 (non-potable) 供灌溉與沖廁使用
  8. 溢流水 (overflow) 導入花園滲透渠 (soakaway)`,
  },
  {
    id: "t1-14",
    type: "Mixed",
    prompt:
      "The chart and table below give information about student enrolment and graduate employment at one university.",
    data: `圖一：各學院入學人數（單位：人）

學院              2015     2020     2025
Business          2,400    2,900    3,600
Engineering       1,800    2,300    3,100
Arts              2,100    1,700    1,200
Science           1,500    1,800    2,000

表一：2025 年畢業後六個月就業狀況（單位：%）

學院            受僱     繼續升學     求職中
Business         78         14          8
Engineering      84          9          7
Arts             55         28         17
Science          67         22         11`,
  },
  {
    id: "t1-15",
    type: "Mixed",
    prompt:
      "The graph and pie chart below show water consumption in one country over time and by sector in the most recent year.",
    data: `圖一：全國用水總量（單位：億立方公尺）

年份     用水量
1995      142
2005      168
2015      181
2025      174

圖二：2025 年各部門用水占比（%）

部門                占比
Agriculture          61
Industry             22
Domestic             14
Public services       3`,
  },
];

/**
 * Task 2 範例題目（公開版）
 * 原始版本的 18 題取自補習班講義收錄的考古題，屬第三方著作，公開版不收錄。
 * 以下 6 題為自行撰寫的示範題目，涵蓋五種常見題型；可依同樣格式自行增補。
 */
export const TASK2_QUESTIONS: Task2Question[] = [
  {
    id: "t2-01",
    type: "Agree / Disagree",
    question:
      "Some people argue that cities should make public transport completely free in order to reduce traffic and air pollution. To what extent do you agree or disagree?",
    source: "範例題目（自行撰寫）",
  },
  {
    id: "t2-02",
    type: "Discuss Both Views",
    question:
      "Some people believe that university education should focus on preparing students for specific jobs, while others think it should develop broader knowledge and critical thinking. Discuss both views and give your own opinion.",
    source: "範例題目（自行撰寫）",
  },
  {
    id: "t2-03",
    type: "Advantages vs Disadvantages",
    question:
      "More and more companies now allow employees to work from home for several days a week. Do the advantages of this arrangement outweigh the disadvantages?",
    source: "範例題目（自行撰寫）",
  },
  {
    id: "t2-04",
    type: "Positive or Negative",
    question:
      "In many countries, young adults are choosing to live with their parents for longer before moving into their own homes. Is this a positive or negative development?",
    source: "範例題目（自行撰寫）",
  },
  {
    id: "t2-05",
    type: "Causes & Solutions",
    question:
      "In many places, small local shops are closing because people increasingly buy goods online. What are the causes of this trend, and what can be done to support local businesses?",
    source: "範例題目（自行撰寫）",
  },
  {
    id: "t2-06",
    type: "Agree / Disagree",
    question:
      "Schools should teach students practical skills such as managing money and cooking, even if this means spending less time on traditional academic subjects. To what extent do you agree or disagree?",
    source: "範例題目（自行撰寫）",
  },
];

export interface TopicGroup {
  no: number;
  en: string;
  zh: string;
  questions: string[];
}

/** Speaking Part 3 / Writing Part 2 常見主題（口說練習與寫作延伸思考用） */
export const COMMON_TOPICS: TopicGroup[] = [];

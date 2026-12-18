// Generated from backend/src/seed.py (HOMES, NEEDS, PLEDGES). Every name, address and ID is made up.
// [receiverId, name, type, city, locality, address, about, [days, from, to], verified, darpanId]
export const HOMES = [
  ["home_chamundi", "Chamundi Night Shelter", "night_shelter", "Mysuru", "Nazarbad", "Behind the city bus stand, Nazarbad Main Road", "Beds for 60 men and 20 women through the winter, most of them daily-wage workers.", [["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], "16:00", "21:00"], true, null],
  ["home_nammane", "Kaagada Doni Children's Home", "orphanage", "Mysuru", "Kuvempunagar", "4th Cross, near the water tank, Kuvempunagar", "Home for 48 boys and girls aged 4 to 15 who study at the government school nearby.", [["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], "10:00", "17:00"], true, null],
  ["home_hiriyara", "Hiriyara Angala", "old_age_home", "Mysuru", "Gokulam", "2nd Main, Gokulam 3rd Stage", "Care home for 35 elders, 22 women and 13 men, several of whom cannot walk on their own.", [["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], "10:00", "16:00"], true, "KA/2019/0246813"],
  ["home_spandana", "Hodike Seva Trust", "ngo", "Mysuru", "Bannimantap", "Opposite the bus depot, Bannimantap Extension", "Volunteers who take blankets on night rounds to about 200 people sleeping near the station and markets.", [["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], "17:00", "20:00"], true, null],
  ["home_neralu", "Neralu Elders' Home", "old_age_home", "Mysuru", "Saraswathipuram", "8th Main, Saraswathipuram", "Home for 28 elders, most of them widows with no family to look after them.", [["Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], "10:00", "16:00"], true, null],
  ["home_mungaaru", "Mungaaru Boys' Home", "orphanage", "Mysuru", "Vijayanagar", "Ring Road service lane, Vijayanagar 2nd Stage", "Home for 36 boys aged 6 to 14 who come back from school by 4 pm.", [["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], "15:00", "19:00"], true, "KA/2017/0112958"],
  ["home_mallige", "Mallige Night Shelter", "night_shelter", "Mysuru", "Hebbal", "Near the industrial area gate, Hebbal", "Shelter for 40 men and 15 women, open from 7 pm to 7 am through the cold months.", [["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], "17:00", "21:00"], true, null],
  ["home_bechcha", "Bechcha Kai Foundation", "ngo", "Mysuru", "Chamundipuram", "1st Cross, Chamundipuram", "Students and retired teachers who give mufflers and blankets to about 60 families living on pavements.", [["Sat", "Sun"], "09:00", "13:00"], false, null],
  ["home_kr_shelter", "Hoovina Angadi Night Shelter", "night_shelter", "Bengaluru", "KR Market", "Behind the flower market, KR Market", "Night shelter for 90 people, mostly porters and flower market workers.", [["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], "17:00", "22:00"], true, null],
  ["home_belaku", "Kiranvalli Children's Home", "orphanage", "Bengaluru", "Jayanagar", "9th Block, Jayanagar", "Home for 60 girls aged 3 to 16.", [["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], "10:00", "17:00"], true, "KA/2021/0290376"],
  ["home_sandhya", "Sanjemane Elders' Home", "old_age_home", "Bengaluru", "Malleshwaram", "15th Cross, Malleshwaram", "Home for 40 elders, about half of them bedridden.", [["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], "10:00", "16:00"], true, null],
  ["home_tangali", "Tangali Night Shelter", "night_shelter", "Bengaluru", "Shivajinagar", "Lane behind the bus station, Shivajinagar", "Shelter for 45 women and their young children.", [["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], "16:00", "20:00"], false, null],
  ["home_kambali", "Kambali Collective", "ngo", "Bengaluru", "Koramangala", "5th Block community hall, Koramangala", "Volunteers who run street blanket drives across south Bengaluru on winter nights, reaching about 400 people.", [["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], "18:00", "21:00"], true, null],
  ["home_akkareya", "Akkareya Boys' Home", "orphanage", "Bengaluru", "Yeshwanthpur", "Near the railway colony, Yeshwanthpur", "Home for 42 boys aged 5 to 16.", [["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], "15:00", "19:00"], true, null],
  ["home_hasirumane", "Hasirumane Elders' Home", "old_age_home", "Bengaluru", "Whitefield", "Off Varthur Road, Whitefield", "Home for 32 elders, many of them retired factory workers.", [["Mon", "Tue", "Wed", "Thu", "Fri"], "11:00", "17:00"], true, null],
  ["home_raatri", "Raatri Rounds Collective", "ngo", "Bengaluru", "BTM Layout", "2nd Stage, BTM Layout", "Students and young professionals who hand out blankets at bus stops and under flyovers on weekend nights.", [["Fri", "Sat", "Sun"], "17:00", "21:00"], true, null],
];

// receiverId -> [category, group, size, qty, urgency, note]
export const NEEDS = {
  "home_chamundi": [
    ["jacket", "men", "L", 12, "high", ""],
    ["jacket", "men", "XL", 8, "high", ""],
    ["blanket", "any", "Free", 40, "high", "For the new night shelter wing"],
    ["jacket", "women", "M", 10, "medium", ""],
    ["socks", "any", "Free", 40, "medium", ""],
  ],
  "home_nammane": [
    ["sweater", "girls", "8-10y", 15, "high", ""],
    ["sweater", "boys", "8-10y", 12, "high", ""],
    ["jacket", "boys", "11-14y", 10, "medium", ""],
    ["monkey_cap", "boys", "Free", 14, "medium", ""],
    ["socks", "girls", "Free", 18, "low", "Children's sizes, for school"],
  ],
  "home_hiriyara": [
    ["shawl", "any", "Free", 20, "high", "Elders feel the cold at night, wool preferred"],
    ["thermal", "women", "L", 12, "medium", ""],
    ["thermal", "men", "L", 8, "medium", ""],
    ["blanket", "any", "Free", 15, "medium", ""],
    ["socks", "any", "Free", 30, "low", ""],
  ],
  "home_spandana": [
    ["blanket", "any", "Free", 120, "high", "We hand these out on night rounds after 10 pm"],
    ["muffler", "any", "Free", 80, "medium", ""],
    ["monkey_cap", "any", "Free", 60, "medium", ""],
  ],
  "home_neralu": [
    ["shawl", "any", "Free", 18, "high", ""],
    ["sweater", "women", "L", 10, "high", ""],
    ["sweater", "women", "XL", 6, "medium", ""],
    ["blanket", "any", "Free", 12, "medium", ""],
  ],
  "home_mungaaru": [
    ["hoodie", "boys", "11-14y", 14, "high", ""],
    ["sweater", "boys", "5-7y", 8, "medium", ""],
    ["monkey_cap", "boys", "Free", 36, "medium", "One for every boy"],
    ["socks", "boys", "Free", 36, "low", ""],
    ["gloves", "boys", "Free", 20, "low", ""],
  ],
  "home_mallige": [
    ["jacket", "men", "M", 10, "high", ""],
    ["jacket", "women", "L", 8, "high", ""],
    ["blanket", "any", "Free", 30, "high", ""],
    ["thermal", "men", "L", 10, "medium", ""],
  ],
  "home_bechcha": [
    ["blanket", "any", "Free", 50, "high", ""],
    ["muffler", "any", "Free", 40, "medium", ""],
    ["sweater", "toddler", "2-4y", 15, "medium", "For small children in the families we visit"],
  ],
  "home_kr_shelter": [
    ["jacket", "men", "L", 20, "high", ""],
    ["jacket", "men", "XL", 12, "high", ""],
    ["blanket", "any", "Free", 60, "high", ""],
    ["thermal", "men", "M", 15, "medium", ""],
    ["jacket", "women", "M", 8, "medium", "For the new women's room"],
  ],
  "home_belaku": [
    ["sweater", "girls", "5-7y", 18, "high", ""],
    ["jacket", "girls", "8-10y", 12, "high", ""],
    ["sweater", "girls", "11-14y", 14, "medium", ""],
    ["monkey_cap", "girls", "Free", 30, "low", ""],
    ["socks", "girls", "Free", 60, "low", "One pair for every girl"],
  ],
  "home_sandhya": [
    ["shawl", "any", "Free", 25, "high", "Elders feel the cold at night, wool preferred"],
    ["blanket", "any", "Free", 20, "high", ""],
    ["sweater", "men", "L", 10, "medium", ""],
    ["thermal", "women", "M", 12, "medium", ""],
    ["socks", "any", "Free", 40, "low", ""],
  ],
  "home_tangali": [
    ["jacket", "women", "M", 12, "high", ""],
    ["jacket", "women", "L", 10, "high", ""],
    ["blanket", "any", "Free", 35, "high", ""],
    ["sweater", "toddler", "2-4y", 10, "medium", ""],
  ],
  "home_kambali": [
    ["blanket", "any", "Free", 200, "high", "For the night drives under the flyovers"],
    ["muffler", "any", "Free", 150, "medium", ""],
    ["monkey_cap", "any", "Free", 100, "medium", ""],
    ["gloves", "any", "Free", 80, "low", ""],
  ],
  "home_akkareya": [
    ["jacket", "boys", "11-14y", 15, "high", ""],
    ["sweater", "boys", "8-10y", 12, "high", ""],
    ["hoodie", "boys", "5-7y", 8, "medium", ""],
    ["socks", "boys", "Free", 42, "low", ""],
  ],
  "home_hasirumane": [
    ["shawl", "any", "Free", 15, "high", ""],
    ["thermal", "men", "XL", 8, "medium", ""],
    ["thermal", "women", "L", 10, "medium", ""],
    ["blanket", "any", "Free", 16, "medium", ""],
  ],
  "home_raatri": [
    ["blanket", "any", "Free", 120, "high", ""],
    ["muffler", "any", "Free", 90, "medium", ""],
    ["jacket", "men", "L", 20, "medium", "For watchmen and drivers who sleep in the open"],
  ],
};

// [receiverId, category, group, size, qty, condition, donorName, phone suffix, when, day offset, hour, code]
// when: "past" pledges are delivered (settled as received); "next" pledges stay open.
export const PLEDGES = [
  ["home_chamundi", "jacket", "men", "L", 4, "gently_used", "Ananya R", "01", "past", 1, 17, null],
  ["home_chamundi", "jacket", "men", "L", 3, "gently_used", "Rahul M", "02", "next", 0, 18, "WM-2412"],
  ["home_chamundi", "jacket", "men", "L", 2, "new", "Farah S", "03", "next", 1, 17, null],
  ["home_chamundi", "blanket", "any", "Free", 10, "new", "Deepak K", "04", "past", 2, 19, null],
  ["home_hiriyara", "shawl", "any", "Free", 6, "gently_used", "Lakshmi N", "05", "next", 2, 11, null],
  ["home_nammane", "sweater", "girls", "8-10y", 5, "gently_used", "Priya S", "06", "next", 1, 15, null],
  ["home_kr_shelter", "blanket", "any", "Free", 15, "new", "Arjun V", "07", "past", 1, 19, null],
  ["home_belaku", "sweater", "girls", "5-7y", 6, "gently_used", "Meera J", "08", "next", 2, 12, null],
  ["home_kambali", "blanket", "any", "Free", 25, "new", "Sneha P", "09", "next", 1, 19, null],
  ["home_sandhya", "shawl", "any", "Free", 8, "gently_used", "Karthik B", "10", "past", 1, 11, null],
];

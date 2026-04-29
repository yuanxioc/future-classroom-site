import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROFILE_DIR = path.join(ROOT, ".edge-profile");
const DATA_FILE = path.join(ROOT, "data", "week.json");

const BASE_URL = "https://jwgl.bupt.edu.cn";
const MAIN_PATH = "/jsxsd/framework/xsMain_bjyddx.jsp";
const CLASSROOM_PATH = "/jsxsd/kbcx/kbxx_classroom";
const QUERY_PATH = "/jsxsd/kbcx/kbxx_classroom_ifr";
const PERSON_PATH = "/jsxsd/framework/xsdPerson.jsp";

const BUILDING = {
  name: "未来学习大楼",
  campus: "校本部",
  campusId: "01",
  buildingId: "59D5CE4D8DB44E5F8AAE1F61D70E679A",
};

const DEFAULT_TIME_MODE_ID = "9475847A3F3033D1E05377B5030AA94D";
const PERIODS = [
  ["01", "08:00-08:45"],
  ["02", "08:50-09:35"],
  ["03", "09:50-10:35"],
  ["04", "10:40-11:25"],
  ["05", "11:30-12:15"],
  ["06", "13:00-13:45"],
  ["07", "13:50-14:35"],
  ["08", "14:45-15:30"],
  ["09", "15:40-16:25"],
  ["10", "16:35-17:20"],
  ["11", "17:25-18:10"],
  ["12", "18:30-19:15"],
  ["13", "19:20-20:05"],
  ["14", "20:10-20:55"],
];
const WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

main().catch((error) => {
  console.error(`更新失败：${error.message}`);
  process.exitCode = 1;
});

async function main() {
  await mkdir(path.dirname(DATA_FILE), { recursive: true });

  const context = await launchContext();
  const page = await context.newPage();

  try {
    await ensureLoggedIn(page);
    const courseContext = await readCourseContext(page);
    const parsedDays = [];

    for (let weekday = 1; weekday <= 7; weekday += 1) {
      console.log(`抓取${WEEKDAYS[weekday - 1]}课表...`);
      const html = await queryClassroomDay(page, courseContext, weekday);
      parsedDays.push(await parseDayTable(page, html, weekday));
    }

    const data = buildWeekData(courseContext, parsedDays);
    await assertNoSensitiveFields(data);
    const changed = await writeJsonIfChanged(DATA_FILE, data);

    console.log(changed ? `已生成 ${path.relative(ROOT, DATA_FILE)}` : "data/week.json 没有变化。");
    console.log(`数据：${data.term} 第 ${data.week} 周，${data.rooms.length} 间教室`);
  } finally {
    await context.close();
    await cleanupProfileCache();
  }
}

async function launchContext() {
  const options = {
    headless: false,
    viewport: { width: 1280, height: 820 },
  };

  try {
    return await chromium.launchPersistentContext(PROFILE_DIR, {
      ...options,
      channel: "msedge",
    });
  } catch (error) {
    throw new Error(`启动 Microsoft Edge 失败。请确认电脑已安装 Edge。原始错误：${error.message}`);
  }
}

async function cleanupProfileCache() {
  const cacheDirs = [
    path.join(PROFILE_DIR, "Default", "Cache"),
    path.join(PROFILE_DIR, "Default", "Code Cache"),
    path.join(PROFILE_DIR, "Default", "GPUCache"),
    path.join(PROFILE_DIR, "Default", "DawnCache"),
    path.join(PROFILE_DIR, "Default", "Service Worker", "CacheStorage"),
    path.join(PROFILE_DIR, "Default", "Service Worker", "ScriptCache"),
    path.join(PROFILE_DIR, "ShaderCache"),
    path.join(PROFILE_DIR, "GrShaderCache"),
  ];

  for (const dir of cacheDirs) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function ensureLoggedIn(page) {
  await page.goto(BASE_URL + MAIN_PATH, { waitUntil: "domcontentloaded" });

  if (await hasLoginForm(page)) {
    console.log("检测到教务系统未登录。请在弹出的浏览器中手动登录。");
    const rl = readline.createInterface({ input, output });
    await rl.question("登录完成并进入教务系统首页后，按 Enter 继续...");
    rl.close();
  }

  await page.goto(BASE_URL + MAIN_PATH, { waitUntil: "domcontentloaded" });
  if (await hasLoginForm(page)) {
    throw new Error("仍未检测到有效登录态。请确认已在浏览器中登录教务系统。");
  }
}

async function hasLoginForm(page) {
  const text = await page.locator("body").innerText({ timeout: 5000 }).catch(() => "");
  return /用户登录|请输入账号|请输入密码/.test(text) || /logon|login/i.test(page.url());
}

async function readCourseContext(page) {
  const info = await page.evaluate(
    async ({ classroomPath, personPath, defaultTimeModeId }) => {
      const parseHtml = (html) => new DOMParser().parseFromString(html, "text/html");
      const assertLoggedIn = (html) => {
        const text = String(html || "").replace(/\s+/g, "");
        if (text.includes("用户登录") || text.includes("请输入账号") || text.includes("非法访问")) {
          throw new Error("教务登录态已过期，无法读取教室课表页。");
        }
      };
      const fetchText = async (path) => {
        const response = await fetch(path, { credentials: "include" });
        const text = await response.text();
        if (!response.ok) throw new Error(`HTTP ${response.status}: ${path}`);
        assertLoggedIn(text);
        return text;
      };

      const classroomHtml = await fetchText(classroomPath);
      const classroomDoc = parseHtml(classroomHtml);
      const term = classroomDoc.querySelector("#xnxqh")?.value || "";
      const timeMode = classroomDoc.querySelector("#kbjcmsid")?.value || defaultTimeModeId;

      const personHtml = await fetchText(personPath);
      const week =
        classroomDoc.querySelector("#xkzc")?.value ||
        classroomDoc.querySelector("#zc1")?.value ||
        personHtml.match(/var\s+dqzc\s*=\s*['"](\d+)['"]/)?.[1] ||
        personHtml.match(/第\s*(\d+)\s*周/)?.[1] ||
        "";

      return { term, timeMode, week };
    },
    {
      classroomPath: CLASSROOM_PATH,
      personPath: PERSON_PATH,
      defaultTimeModeId: DEFAULT_TIME_MODE_ID,
    },
  );

  if (!info.term) throw new Error("没有识别到当前学期。");
  if (!info.week) throw new Error("没有识别到当前周次。");
  return info;
}

async function queryClassroomDay(page, courseContext, weekday) {
  return await page.evaluate(
    async ({ queryPath, building, courseContext, weekday }) => {
      const params = new URLSearchParams({
        xnxqh: courseContext.term,
        kbjcmsid: courseContext.timeMode,
        skyx: "",
        xqid: building.campusId,
        jzwid: building.buildingId,
        skjsid: "",
        skjs: "",
        zc1: String(courseContext.week),
        zc2: String(courseContext.week),
        skxq1: String(weekday),
        skxq2: String(weekday),
        jc1: "01",
        jc2: "14",
        key: "",
      });

      const response = await fetch(queryPath, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
      });
      const html = await response.text();
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${queryPath}`);

      const text = html.replace(/\s+/g, "");
      if (text.includes("用户登录") || text.includes("请输入账号") || text.includes("非法访问")) {
        throw new Error("教务登录态不可用，查询被重定向到登录或非法访问页面。");
      }
      return html;
    },
    { queryPath: QUERY_PATH, building: BUILDING, courseContext, weekday },
  );
}

async function parseDayTable(page, html, weekday) {
  return await page.evaluate(
    ({ html, periods, weekday }) => {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const table = doc.querySelector("#kbtable");
      if (!table || table.rows.length < 3) {
        throw new Error("没有解析到 #kbtable 课表。");
      }

      const dataRows = Array.from(table.rows).slice(2);
      const firstDataRow = dataRows.find((row) => cleanText(row.cells[0]?.innerText));
      const weekWideCellCount = 1 + 7 * periods.length;
      const periodOffset =
        firstDataRow && firstDataRow.cells.length >= weekWideCellCount ? (Number(weekday) - 1) * periods.length : 0;

      const rooms = [];
      const day = {
        weekday: Number(weekday),
        periods: periods.map(([id, time], index) => ({
          id,
          time,
          availableRooms: [],
          occupiedRooms: [],
          cellIndex: 1 + periodOffset + index,
        })),
      };

      for (const row of dataRows) {
        const room = parseRoom(row.cells[0]?.innerText);
        if (!room.name) continue;
        rooms.push(room);

        for (const period of day.periods) {
          const value = cleanText(row.cells[period.cellIndex]?.innerText);
          if (value) period.occupiedRooms.push(room.name);
          else period.availableRooms.push(room.name);
        }
      }

      return {
        weekday: day.weekday,
        rooms,
        periods: day.periods.map(({ id, time, availableRooms, occupiedRooms }) => ({
          id,
          time,
          availableRooms,
          occupiedRooms,
        })),
      };

      function parseRoom(value) {
        const text = cleanText(value);
        if (!text) return { name: "", capacity: null };

        const capacity =
          text.match(/(?:容量|座位|人数)[:：]?\s*(\d+)/)?.[1] ||
          text.match(/[（(]\s*(\d+)\s*(?:人|座)?\s*[)）]$/)?.[1] ||
          null;
        const name = text
          .replace(/\s*(?:容量|座位|人数)[:：]?\s*\d+\s*$/, "")
          .replace(/[（(]\s*\d+\s*(?:人|座)?\s*[)）]$/, "")
          .trim();

        return { name: name || text, capacity: capacity ? Number(capacity) : null };
      }

      function cleanText(value) {
        return String(value || "").replace(/\s+/g, " ").trim();
      }
    },
    { html, periods: PERIODS, weekday },
  );
}

function buildWeekData(courseContext, parsedDays) {
  const monday = getCurrentWeekMonday();
  const sortedDays = parsedDays.slice().sort((left, right) => left.weekday - right.weekday);
  const rooms = sortRooms(uniqueRooms(sortedDays.flatMap((day) => day.rooms)));
  const days = sortedDays.map((day, index) => ({
    weekday: day.weekday,
    label: WEEKDAYS[day.weekday - 1] || `周${day.weekday}`,
    date: addDays(monday, index),
    periods: day.periods.map((period) => ({
      id: period.id,
      time: period.time,
      availableRooms: sortRooms(period.availableRooms),
      occupiedRooms: sortRooms(period.occupiedRooms),
    })),
  }));

  return {
    schemaVersion: 1,
    isSample: false,
    generatedAt: new Date().toISOString(),
    term: courseContext.term,
    week: Number(courseContext.week),
    building: BUILDING,
    periods: PERIODS.map(([id, time]) => ({ id, time })),
    rooms,
    days,
  };
}

function uniqueRooms(rooms) {
  const map = new Map();
  for (const room of rooms) {
    if (!map.has(room.name)) map.set(room.name, room);
  }
  return Array.from(map.values());
}

function sortRooms(rooms) {
  return rooms
    .slice()
    .sort((left, right) => compareRoomName(typeof left === "string" ? left : left.name, typeof right === "string" ? right : right.name));
}

function compareRoomName(left, right) {
  const a = roomSortKey(left);
  const b = roomSortKey(right);
  if (a.priority !== b.priority) return a.priority - b.priority;
  if (a.floor !== b.floor) return a.floor - b.floor;
  if (a.number !== b.number) return a.number - b.number;
  return left.localeCompare(right, "zh-CN");
}

function roomSortKey(roomName) {
  const text = String(roomName || "");
  const roomPart = text.includes("-") ? text.slice(text.indexOf("-") + 1) : text;
  const match = roomPart.match(/\d+/);
  const number = match ? Number(match[0]) : Number.MAX_SAFE_INTEGER;
  const simple = match ? match[0] : "";
  const preferred = ["101", "105"];
  const preferredIndex = preferred.indexOf(simple);
  return {
    priority: preferredIndex === -1 ? 99 : preferredIndex,
    floor: Math.floor(number / 100),
    number,
  };
}

function getCurrentWeekMonday() {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const weekday = now.getDay() === 0 ? 7 : now.getDay();
  now.setDate(now.getDate() - weekday + 1);
  return now;
}

function addDays(date, offset) {
  const next = new Date(date);
  next.setDate(date.getDate() + offset);
  return toDateKey(next);
}

function toDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

async function assertNoSensitiveFields(data) {
  const text = JSON.stringify(data);
  const forbidden = ["cookie", "password", "passwd", "authorization", "token", "JSESSIONID", "useraccount"];
  const hit = forbidden.find((word) => text.toLowerCase().includes(word.toLowerCase()));
  if (hit) throw new Error(`生成数据疑似包含敏感字段：${hit}`);
}

async function writeJsonIfChanged(file, data) {
  const content = `${JSON.stringify(data, null, 2)}\n`;
  const previous = await readFile(file, "utf8").catch(() => "");
  if (previous === content) return false;
  await writeFile(file, content, "utf8");
  return true;
}

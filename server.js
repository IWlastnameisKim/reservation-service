// 예약 접수 서비스 (reservation-service)
//
// 서버 간 통신을 실습하기 위한 작은 서비스입니다.
// 클라이언트는 이 서비스만 호출하고, 이 서비스가 뒤에서 Restful-booker(예약 API)를 호출합니다.
//
//   클라이언트 ──→ reservation-service (3002) ──→ Restful-booker (3001)
//
// 하는 일
//   1. 자기 형식의 요청을 받아 검증한다 (잘못된 요청은 Restful-booker를 호출하지 않고 400)
//   2. Restful-booker 형식으로 바꿔서 호출한다
//   3. Restful-booker 응답을 자기 형식으로 바꿔서 돌려준다
//   4. Restful-booker가 실패하거나 응답하지 않으면 그 사실을 알려 준다 (502, 503, 504)
//
// 실행: npm start   (= node --env-file=.env server.js)
//
// 설정 (환경변수, 모두 필수)
//   PORT                     이 서비스의 포트
//   BOOKING_API_URL          Restful-booker 주소
//   BOOKING_API_USER         삭제할 때 쓰는 계정
//   BOOKING_API_PASSWORD     삭제할 때 쓰는 비밀번호
//   BOOKING_API_TIMEOUT_MS   Restful-booker 응답 대기 시간 (밀리초)
//   코드에 기본값을 두지 않습니다. 설정을 빠뜨리면 엉뚱한 서버나 계정으로 조용히 실행되는 대신,
//   어떤 값이 없는지 알려 주고 시작하지 않습니다. .env.example을 복사해 .env를 만들어 사용합니다.
//
// Node.js 기본 모듈만 사용합니다 (추가 설치 없음).

const http = require("http");

// ---------- 설정 읽기 (기본값 없음, 빠지거나 잘못되면 시작하지 않음) ----------

const configErrors = [];
function env(name, check, hint) {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") configErrors.push(`${name}: 값이 없음`);
  else if (check && !check(value)) configErrors.push(`${name}: "${value}"는 ${hint}`);
  return value;
}
const isPositiveInt = (v) => /^\d+$/.test(v) && Number(v) > 0;
const isHttpUrl = (v) => { try { return /^https?:$/.test(new URL(v).protocol); } catch { return false; } };

const PORT = Number(env("PORT", isPositiveInt, "양의 정수여야 함"));
const BOOKING_API_URL_RAW = env("BOOKING_API_URL", isHttpUrl, "http:// 또는 https:// 주소여야 함");
const BOOKING_API_USER = env("BOOKING_API_USER");
const BOOKING_API_PASSWORD = env("BOOKING_API_PASSWORD");
const TIMEOUT_MS = Number(env("BOOKING_API_TIMEOUT_MS", isPositiveInt, "양의 정수(밀리초)여야 함"));

if (configErrors.length) {
  console.error("[설정 오류] 서비스를 시작하지 않습니다.");
  for (const e of configErrors) console.error(`  - ${e}`);
  console.error(".env.example을 참고해 .env를 확인하세요.");
  process.exit(1);
}
const BOOKING_API_URL = BOOKING_API_URL_RAW.replace(/\/$/, ""); // 끝의 / 제거 (뒤에 /booking을 붙이므로)

// ---------- Restful-booker 호출 ----------

class UpstreamError extends Error {
  constructor(status, body) {
    super(`upstream ${status}`);
    this.status = status; // 503: 연결 실패, 504: 시간 초과
    this.body = body;
  }
}

// Restful-booker를 호출하고, 주고받은 내용을 터미널에 남긴다 (서버 간 호출이 눈에 보이도록)
async function callBookingApi(method, path, { body, headers = {} } = {}) {
  const url = `${BOOKING_API_URL}${path}`;
  const started = Date.now();
  const shown = body && body.password ? { ...body, password: "****" } : body; // 비밀번호는 로그에 남기지 않음
  console.log(`  [→ booking-api] ${method} ${path}${shown ? ` ${JSON.stringify(shown)}` : ""}`);
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const timeout = err.name === "TimeoutError";
    console.log(`  [← booking-api] ${timeout ? "시간 초과" : "연결 실패"} (${Date.now() - started}ms)`);
    throw new UpstreamError(timeout ? 504 : 503);
  }
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* JSON이 아니면 글자 그대로 */ }
  console.log(`  [← booking-api] ${res.status} (${Date.now() - started}ms)`);
  return { status: res.status, data };
}

// ---------- 형식 변환 ----------

// 서비스 형식 → Restful-booker 형식
function toBooking(r) {
  return {
    firstname: r.guest.firstName,
    lastname: r.guest.lastName,
    totalprice: r.price,
    depositpaid: r.deposit,
    bookingdates: { checkin: r.stay.checkIn, checkout: r.stay.checkOut },
    ...(r.request !== undefined ? { additionalneeds: r.request } : {}),
  };
}

// Restful-booker 형식 → 서비스 형식
function toReservation(id, b) {
  return {
    reservationId: id,
    status: "CONFIRMED",
    guest: { firstName: b.firstname, lastName: b.lastname },
    stay: { checkIn: b.bookingdates.checkin, checkOut: b.bookingdates.checkout },
    price: b.totalprice,
    deposit: b.depositpaid,
    ...(b.additionalneeds !== undefined ? { request: b.additionalneeds } : {}),
  };
}

// ---------- 요청 검증 (이 서비스의 규칙) ----------

const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v; // 2026-02-30 같은 없는 날짜 거름
const isName = (v) => typeof v === "string" && v.length > 0 && !/\s/.test(v); // 공백 문자(스페이스, 탭 등)가 하나도 없어야 함

function validate(r) {
  if (!r || typeof r !== "object") return ["body", "JSON 객체여야 합니다"];
  if (!r.guest || !isName(r.guest.firstName)) return ["guest.firstName", "공백 없는, 비어 있지 않은 문자열이어야 합니다"];
  if (!isName(r.guest.lastName)) return ["guest.lastName", "공백 없는, 비어 있지 않은 문자열이어야 합니다"];
  if (!r.stay || !isDate(r.stay.checkIn)) return ["stay.checkIn", "YYYY-MM-DD 형식의 날짜여야 합니다"];
  if (!isDate(r.stay.checkOut)) return ["stay.checkOut", "YYYY-MM-DD 형식의 날짜여야 합니다"];
  if (r.stay.checkOut <= r.stay.checkIn) return ["stay.checkOut", "checkIn보다 뒤여야 합니다 (최소 1박)"];
  if (!Number.isInteger(r.price) || r.price < 0) return ["price", "0 이상의 정수여야 합니다"];
  if (typeof r.deposit !== "boolean") return ["deposit", "true 또는 false여야 합니다"];
  if (r.request !== undefined && typeof r.request !== "string") return ["request", "문자열이어야 합니다"];
  return null;
}

// ---------- 처리 ----------

async function createReservation(req) {
  const problem = validate(req.body);
  if (problem) return [400, { error: "VALIDATION_ERROR", field: problem[0], message: problem[1] }]; // 예약 API는 호출하지 않음

  const res = await callBookingApi("POST", "/booking", { body: toBooking(req.body) });
  if (res.status !== 200 || typeof res.data !== "object") {
    return [502, { error: "BOOKING_API_ERROR", upstreamStatus: res.status }];
  }
  return [201, toReservation(res.data.bookingid, res.data.booking)];
}

async function getReservation(id) {
  const res = await callBookingApi("GET", `/booking/${id}`);
  if (res.status === 404) return [404, { error: "NOT_FOUND", reservationId: id }];
  if (res.status !== 200 || typeof res.data !== "object") return [502, { error: "BOOKING_API_ERROR", upstreamStatus: res.status }];
  return [200, toReservation(id, res.data)];
}

async function cancelReservation(id) {
  const auth = await callBookingApi("POST", "/auth", { body: { username: BOOKING_API_USER, password: BOOKING_API_PASSWORD } });
  if (auth.status !== 200 || !auth.data || !auth.data.token) {
    return [502, { error: "BOOKING_API_AUTH_FAILED", upstreamStatus: auth.status }];
  }
  const res = await callBookingApi("DELETE", `/booking/${id}`, { headers: { Cookie: `token=${auth.data.token}` } });
  if (res.status === 201) return [204, null];
  if (res.status === 404 || res.status === 405) return [404, { error: "NOT_FOUND", reservationId: id }]; // Restful-booker는 없는 예약 삭제에 405를 줌
  return [502, { error: "BOOKING_API_ERROR", upstreamStatus: res.status }];
}

async function health() {
  try {
    const res = await callBookingApi("GET", "/ping");
    return [200, { status: "UP", bookingApi: res.status === 201 ? "UP" : `ERROR ${res.status}` }];
  } catch {
    return [200, { status: "UP", bookingApi: "DOWN" }];
  }
}

// ---------- 라우팅 ----------

async function route(req) {
  const [path] = req.url.split("?");
  const id = (path.match(/^\/reservations\/(\d+)$/) || [])[1];
  if (req.method === "GET" && path === "/health") return health();
  if (req.method === "POST" && path === "/reservations") return createReservation(req);
  if (req.method === "GET" && id) return getReservation(Number(id));
  if (req.method === "DELETE" && id) return cancelReservation(Number(id));
  return [404, { error: "NO_ROUTE", method: req.method, path }];
}

const server = http.createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  console.log(`[요청] ${req.method} ${req.url}${raw ? ` ${raw.replace(/\s+/g, " ")}` : ""}`);

  let status, payload;
  try {
    req.body = raw ? JSON.parse(raw) : undefined;
    [status, payload] = await route(req);
  } catch (err) {
    if (err instanceof SyntaxError) [status, payload] = [400, { error: "INVALID_JSON" }];
    else if (err instanceof UpstreamError) {
      [status, payload] = [err.status, { error: err.status === 504 ? "BOOKING_API_TIMEOUT" : "BOOKING_API_UNAVAILABLE" }];
    } else {
      console.error(err);
      [status, payload] = [500, { error: "INTERNAL_ERROR" }];
    }
  }
  console.log(`[응답] ${status}${payload ? ` ${JSON.stringify(payload)}` : ""}\n`);
  res.writeHead(status, payload ? { "Content-Type": "application/json; charset=utf-8" } : {});
  res.end(payload ? JSON.stringify(payload) : undefined);
});

server.listen(PORT, () => {
  console.log(`reservation-service 실행 중: http://localhost:${PORT}`);
  console.log(`예약 API(Restful-booker): ${BOOKING_API_URL}\n`);
});

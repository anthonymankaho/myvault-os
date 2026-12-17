// Two HR jobs for Momo: revise final in/out times, and submit a medical claim.
// Both writes require confirmed: true. A preview never posts a change.
// A blank TMS day needs FT1 and FT6 in the same UpdateCal request.

import { signedSession } from "./hkhrc.js";

const BASE = "https://apps.meyer-mhk.com";
const FILE_TYPES = {
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	pdf: "application/pdf",
};

export function hkDateKey(ms) {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: "Asia/Hong_Kong",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(new Date(ms));
}

export function hkClock(ms) {
	if (ms == null) return "";
	return new Intl.DateTimeFormat("en-GB", {
		timeZone: "Asia/Hong_Kong",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	}).format(new Date(ms));
}

export function netDateMs(value) {
	if (value == null || value === "") return null;
	const match = String(value).match(/\/Date\((-?\d+)\)\//);
	if (match) return Number(match[1]);
	const parsed = Date.parse(value);
	return Number.isNaN(parsed) ? null : parsed;
}

export function hkDateTimeMs(date, time) {
	const [year, month, day] = date.split("-").map(Number);
	const [hour, minute] = time.split(":").map(Number);
	return Date.UTC(year, month - 1, day, hour - 8, minute, 0, 0);
}

function requireDate(value) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) throw new Error("date must be YYYY-MM-DD.");
	return value;
}

function requireTime(value) {
	if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ""))) throw new Error("time must be HH:mm, 24-hour.");
	return value;
}

function displayTime(value) {
	const ms = netDateMs(value);
	if (ms != null && String(value).includes("/Date(")) return hkClock(ms);
	return value == null ? "" : String(value);
}

function filledClock(value) {
	if (value == null || value === "") return "";
	return String(displayTime(value)).trim();
}

const BLANK_FINAL_PAIR = "TMS requires both in_time (FT1) and out_time (FT6) on a blank day.";

function reviseTargets(input) {
	const hasIn = input.in_time != null && String(input.in_time).trim() !== "";
	const hasOut = input.out_time != null && String(input.out_time).trim() !== "";
	const hasDirection = input.direction != null && String(input.direction).trim() !== "";
	const hasTime = input.time != null && String(input.time).trim() !== "";
	if (hasDirection !== hasTime) throw new Error("direction and time must be provided together.");
	let inTime = hasIn ? requireTime(String(input.in_time).trim()) : "";
	let outTime = hasOut ? requireTime(String(input.out_time).trim()) : "";
	let direction = "";
	let time = "";
	if (hasDirection) {
		direction = String(input.direction).trim().toLowerCase();
		time = requireTime(String(input.time).trim());
		if (direction !== "in" && direction !== "out") throw new Error("direction must be in or out.");
		if (direction === "in") {
			if (inTime && inTime !== time) throw new Error("in_time and time do not match.");
			inTime = time;
		} else {
			if (outTime && outTime !== time) throw new Error("out_time and time do not match.");
			outTime = time;
		}
	}
	if (!inTime && !outTime) throw new Error("Provide in_time, out_time, or direction and time.");
	const finalFields = [];
	if (inTime) finalFields.push("FT1");
	if (outTime) finalFields.push("FT6");
	return { inTime, outTime, direction, time, finalFields };
}

function formBody(fields) {
	const body = new URLSearchParams();
	for (const [key, value] of Object.entries(fields)) {
		if (value == null || value === "") continue;
		body.set(key, String(value));
	}
	return body;
}

async function postJson(session, path, payload) {
	const result = await session.request(`${BASE}${path}`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: BASE, referer: `${BASE}/TMS/CLMREC/Index` },
		body: JSON.stringify(payload),
	});
	const text = await result.response.text();
	let json = null;
	try { json = JSON.parse(text); } catch { json = null; }
	return { status: result.response.status, text, json };
}

async function postForm(session, path, fields) {
	const result = await session.request(`${BASE}${path}`, {
		method: "POST",
		headers: {
			"content-type": "application/x-www-form-urlencoded",
			origin: BASE,
			referer: `${BASE}${path}`,
		},
		body: formBody(fields),
	});
	const text = await result.response.text();
	let json = null;
	try { json = JSON.parse(text); } catch { json = null; }
	return { status: result.response.status, text, json };
}

async function openPortal(session, which) {
	const path = which === "ebc" ? "/hkhrc/Home/GetEBCRedirectUrl" : "/hkhrc/Home/GetTMSRedirectUrl";
	const redirect = await session.follow(await session.request(BASE + path));
	const payload = await redirect.response.json();
	if (!payload.url) throw new Error(which === "ebc" ? "EBC did not open." : "TMS did not open.");
	await session.follow(await session.request(payload.url));
}

async function employeeNumber(session) {
	const page = await session.follow(await session.request(`${BASE}/TMS/ADJEMPCLN/Index`));
	const html = await page.response.text();
	const match = html.match(/id="EMPNBR_M10"[^>]*value="([^"]+)"/i);
	if (!match) throw new Error("Employee number was not on Adjust Daily Record.");
	return match[1];
}

function rowsOf(payload) {
	if (Array.isArray(payload)) return payload;
	if (payload && Array.isArray(payload.Data)) return payload.Data;
	return [];
}

function sameDay(row, date) {
	const ms = netDateMs(row.ClnDt) ?? netDateMs(row.Start);
	return ms != null && hkDateKey(ms) === date;
}

function slotClocks(row, prefix) {
	return [1, 2, 3, 4, 5, 6].map((slot) => displayTime(row[`${prefix}${slot}`]));
}

function dayView(row, date) {
	const finals = slotClocks(row, "FT");
	const shifts = slotClocks(row, "ST");
	return {
		date,
		taskId: row.TaskID ?? null,
		in: displayTime(row.In),
		out: displayTime(row.Out),
		punchIn: displayTime(row.PT1),
		punchOut: displayTime(row.PT2),
		finalIn: finals[0],
		finalOut: finals[5],
		finalTimes: finals,
		shiftIn: shifts[0],
		shiftOut: shifts[5],
		shiftTimes: shifts,
		leaveCode: row.LvCd || "",
	};
}

export function finalTimeField(direction) {
	return direction === "in" ? "FT1" : "FT6";
}

export function clockAttachmentName(employee, date, direction) {
	const kind = direction === "in" ? "IN" : "OUT";
	return `${employee}_${date.replaceAll("-", "")}_${kind}.pdf`;
}

export function pageCalendarDate(date) {
	const [year, month, day] = date.split("-").map(Number);
	return `${year}/${month}/${day}`;
}

export function tmsDateText(ms) {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: "Asia/Hong_Kong",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h12",
	}).formatToParts(new Date(ms));
	const get = (type) => parts.find((part) => part.type === type)?.value || "";
	return `${Number(get("month"))}/${Number(get("day"))}/${get("year")} ${Number(get("hour"))}:${get("minute")}:${get("second")} ${get("dayPeriod").toUpperCase()}`;
}

export function tmsErrorText(json) {
	const errors = json && json.Errors;
	if (!errors) return "";
	if (typeof errors === "string") return errors.trim();
	if (Array.isArray(errors)) return errors.map((item) => String(item || "").trim()).filter(Boolean).join("\n");
	const lines = [];
	for (const [field, value] of Object.entries(errors)) {
		const list = value && Array.isArray(value.errors) ? value.errors : Array.isArray(value) ? value : [value];
		for (const item of list) {
			const text = typeof item === "string" ? item.trim() : "";
			if (text) lines.push(field ? `${field}: ${text}` : text);
		}
	}
	return lines.join("\n");
}

function jpegSize(bytes) {
	if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error("The photo is not a jpeg, so it cannot be converted to PDF.");
	let offset = 2;
	while (offset + 9 < bytes.length) {
		if (bytes[offset] !== 0xff) break;
		const marker = bytes[offset + 1];
		if (marker === 0xd8) {
			offset += 2;
			continue;
		}
		if (marker === 0xd9 || marker === 0xda) break;
		const length = (bytes[offset + 2] << 8) + bytes[offset + 3];
		if (length < 2 || offset + 2 + length > bytes.length) break;
		if (marker >= 0xc0 && marker <= 0xc3) {
			return {
				height: (bytes[offset + 5] << 8) + bytes[offset + 6],
				width: (bytes[offset + 7] << 8) + bytes[offset + 8],
				components: bytes[offset + 9],
			};
		}
		offset += 2 + length;
	}
	throw new Error("The photo dimensions could not be read.");
}

function ascii(value) {
	return Uint8Array.from(value, (char) => char.charCodeAt(0));
}

export function jpegToPdf(bytes) {
	const info = jpegSize(bytes);
	const color = { 1: "/DeviceGray", 3: "/DeviceRGB", 4: "/DeviceCMYK" }[info.components];
	if (!color || !info.width || !info.height) throw new Error("This photo uses an unsupported color format. Send a normal jpg.");
	const content = `q\n${info.width} 0 0 ${info.height} 0 0 cm\n/Im Do\nQ\n`;
	const parts = [ascii("%PDF-1.4\n")];
	const offsets = [0];
	const push = (number, body) => {
		offsets[number] = parts.reduce((sum, part) => sum + part.length, 0);
		parts.push(ascii(`${number} 0 obj\n`), body, ascii("\nendobj\n"));
	};
	push(1, ascii("<< /Type /Catalog /Pages 2 0 R >>"));
	push(2, ascii("<< /Type /Pages /Count 1 /Kids [3 0 R] >>"));
	push(3, ascii(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${info.width} ${info.height}] /Contents 4 0 R /Resources << /XObject << /Im 5 0 R >> >> >>`));
	push(4, ascii(`<< /Length ${content.length} >>\nstream\n${content}endstream`));
	offsets[5] = parts.reduce((sum, part) => sum + part.length, 0);
	parts.push(
		ascii("5 0 obj\n"),
		ascii(`<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace ${color} /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`),
		bytes,
		ascii("\nendstream\nendobj\n"),
	);
	const xrefAt = parts.reduce((sum, part) => sum + part.length, 0);
	let xref = "xref\n0 6\n0000000000 65535 f \n";
	for (let number = 1; number <= 5; number += 1) xref += `${String(offsets[number]).padStart(10, "0")} 00000 n \n`;
	xref += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
	parts.push(ascii(xref));
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let cursor = 0;
	for (const part of parts) {
		out.set(part, cursor);
		cursor += part.length;
	}
	return out;
}

function clockPhotos(input) {
	const raw = [];
	if (Array.isArray(input.files)) {
		for (const file of input.files) {
			if (file && typeof file === "object") raw.push(file);
		}
	}
	if (input.file_name || input.file_base64) {
		raw.push({ direction: input.direction, file_name: input.file_name, file_base64: input.file_base64 });
	}
	const seen = new Set();
	return raw.map((file) => {
		const direction = String(file.direction || "").toLowerCase();
		if (direction !== "in" && direction !== "out") throw new Error("Each photo direction must be in or out.");
		if (seen.has(direction)) throw new Error("Send one in photo and one out photo.");
		seen.add(direction);
		const parsed = attachmentBytes(file.file_name || `${direction}.jpg`, file.file_base64);
		if (!parsed) throw new Error("Attach the photo bytes for each clock picture.");
		return { direction, parsed };
	});
}

function pdfAttachment(photo, employee, date) {
	const name = clockAttachmentName(employee, date, photo.direction);
	if (photo.parsed.type === "application/pdf") return { cleanName: name, type: "application/pdf", bytes: photo.parsed.bytes };
	return { cleanName: name, type: "application/pdf", bytes: jpegToPdf(photo.parsed.bytes) };
}

async function calendarRows(session, emp) {
	const got = await postForm(session, "/TMS/ADJEMPCLN/ReadCal", { Id: emp });
	if (got.status >= 400) throw new Error("Adjust Daily Record could not be read.");
	return rowsOf(got.json);
}

export function attachmentBytes(fileName, fileBase64) {
	if (!fileName && !fileBase64) return null;
	if (!fileName || !fileBase64) throw new Error("Attach both file_name and file_base64, or neither.");
	const cleanName = String(fileName).split(/[/\\]/).pop();
	const ext = cleanName.includes(".") ? cleanName.split(".").pop().toLowerCase() : "";
	if (!FILE_TYPES[ext]) throw new Error("The attachment must be a jpg, jpeg, or pdf file.");
	const base64 = String(fileBase64).replace(/^data:[^,]*,/, "").replace(/\s/g, "");
	if (base64.length > 3_500_000) throw new Error("The photo is too large. Send a smaller jpg or pdf, under about 2 MB.");
	const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
	return { cleanName, type: FILE_TYPES[ext], bytes };
}

async function uploadFile(session, path, fields, file) {
	const form = new FormData();
	for (const [key, value] of Object.entries(fields)) form.set(key, value);
	form.set("files", new Blob([file.bytes], { type: file.type }), file.cleanName);
	const result = await session.request(`${BASE}${path}`, { method: "POST", body: form });
	const text = await result.response.text();
	return { status: result.response.status, ok: result.response.status < 400, note: text.slice(0, 180) };
}

export async function hkhrcClockDay(env, input) {
	const date = requireDate(input.date);
	const { session, redactWith } = await signedSession(env);
	await openPortal(session, "tms");
	const emp = await employeeNumber(session);
	const row = (await calendarRows(session, emp)).find((item) => sameDay(item, date));
	if (!row) return redactWith({ saved: false, found: false, date, employee: emp });
	return redactWith({ saved: false, found: true, employee: emp, ...dayView(row, date) });
}

export async function hkhrcReviseTime(env, input) {
	const date = requireDate(input.date);
	const targets = reviseTargets(input);
	const photos = clockPhotos(input);
	const { session, redactWith } = await signedSession(env);
	await openPortal(session, "tms");
	const emp = await employeeNumber(session);
	const row = (await calendarRows(session, emp)).find((item) => sameDay(item, date));
	if (!row) return redactWith({ saved: false, found: false, date, employee: emp });
	const current = dayView(row, date);
	const proposed = {
		...current,
		finalIn: targets.inTime || current.finalIn,
		finalOut: targets.outTime || current.finalOut,
	};
	const attachmentNames = photos.map((photo) => clockAttachmentName(emp, date, photo.direction));
	const nextIn = targets.inTime || filledClock(row.FT1);
	const nextOut = targets.outTime || filledClock(row.FT6);
	const preview = {
		date,
		inTime: targets.inTime,
		outTime: targets.outTime,
		finalFields: targets.finalFields,
		...(targets.direction ? { direction: targets.direction, time: targets.time } : {}),
		...(targets.finalFields.length === 1 ? { finalField: targets.finalFields[0] } : {}),
		current,
		proposed,
		attachments: attachmentNames,
		attachmentFormat: "pdf",
	};
	if (!nextIn || !nextOut) {
		return redactWith({
			...preview,
			saved: false,
			needsConfirmation: false,
			posted: false,
			attachmentsUploaded: false,
			updateCal: { posted: false, ok: false, errors: BLANK_FINAL_PAIR },
			errors: BLANK_FINAL_PAIR,
			message: BLANK_FINAL_PAIR,
		});
	}
	if (input.confirmed !== true) {
		return redactWith({
			...preview,
			saved: false,
			needsConfirmation: true,
			posted: false,
			attachmentsUploaded: false,
		});
	}
	const fields = {};
	for (const [key, value] of Object.entries(row)) {
		if (value == null || value === "") continue;
		const ms = typeof value === "string" && value.includes("/Date(") ? netDateMs(value) : null;
		fields[key] = typeof value === "boolean" ? String(value) : ms == null ? value : tmsDateText(ms);
	}
	if (targets.inTime) fields.FT1 = tmsDateText(hkDateTimeMs(date, targets.inTime));
	if (targets.outTime) fields.FT6 = tmsDateText(hkDateTimeMs(date, targets.outTime));
	fields.FTUpd = "1";
	fields.UpdFT = "1";
	fields.UpdWP = "0";
	const saved = await postForm(session, "/TMS/ADJEMPCLN/UpdateCal", fields);
	const errors = tmsErrorText(saved.json);
	const failed = saved.status >= 400 || errors !== "";
	const attachments = [];
	if (!failed && photos.length) {
		for (const photo of photos) {
			const stored = pdfAttachment(photo, emp, date);
			try {
				const uploaded = await uploadFile(session, "/TMS/ADJEMPCLN/SaveFile", {
					ClnDt: pageCalendarDate(date),
					EmpNbr: emp,
				}, stored);
				attachments.push({ name: stored.cleanName, status: uploaded.status, ok: uploaded.ok });
			} catch (error) {
				attachments.push({ name: stored.cleanName, status: 0, ok: false, error: error.message || "Upload failed." });
			}
		}
	}
	const attachmentsUploaded = !failed && photos.length > 0 && attachments.length === photos.length && attachments.every((item) => item.ok);
	let message = "Final time was sent to Adjust Daily Record.";
	if (failed) {
		message = photos.length
			? "TMS did not accept the time change. Attachments were not uploaded."
			: "TMS did not accept the time change.";
	} else if (photos.length && attachmentsUploaded) {
		message = "Final time was sent to Adjust Daily Record. Attachments were uploaded.";
	} else if (photos.length) {
		message = "Final time was sent to Adjust Daily Record. One or more attachments were not uploaded.";
	}
	return redactWith({
		...preview,
		saved: !failed,
		posted: true,
		attachments: failed ? [] : attachments,
		plannedAttachments: attachmentNames,
		attachmentsUploaded,
		updateCal: { posted: true, ok: !failed, status: saved.status, errors },
		status: saved.status,
		errors,
		message,
	});
}

function listFrom(payload) {
	const rows = Array.isArray(payload) ? payload : rowsOf(payload);
	return rows.slice(0, 40).map((row) => ({
		value: row.BNF || row.CLM || row.LOC || row.CLMNT || row.Value || row.Code || "",
		label: row.Desc || row.Description || row.CLMNT || row.Text || "",
	})).filter((row) => row.value || row.label);
}

export async function hkhrcClaimChoices(env, input) {
	const { session, redactWith } = await signedSession(env);
	await openPortal(session, "tms");
	const emp = await employeeNumber(session);
	await openPortal(session, "ebc");
	const claimants = await postForm(session, "/TMS/CLMREC/GetCLMNT", { EmpNbr: emp });
	const people = listFrom(claimants.json);
	const claimant = String(input.claimant || people[0]?.value || "");
	const info = await postJson(session, "/TMS/CLMREC/GetEmpInfo", {
		EmpNbr: emp,
		RecDt: input.receipt_date || new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Hong_Kong" }).format(new Date()),
	});
	const category = String(input.category || info.json?.EmpCat || "");
	const benefits = listFrom((await postForm(session, "/TMS/CLMREC/GetBNF", {
		Cat: category,
		EmpNbr: emp,
		Clmnt: claimant,
		AgeYr: String(input.age_year || ""),
	})).json);
	const benefit = String(input.benefit_type || benefits[0]?.value || "");
	const claimTypes = benefit ? listFrom((await postForm(session, "/TMS/CLMREC/GetCLM", { Cat: category, BNF: benefit })).json) : [];
	const locations = benefit ? listFrom((await postForm(session, "/TMS/CLMREC/GetLoc", { Cat: category, BNF: benefit })).json) : [];
	return redactWith({
		saved: false,
		employee: emp,
		claimant,
		category,
		claimants: people,
		benefits,
		claimTypes,
		locations,
	});
}

export async function hkhrcMedicalClaim(env, input) {
	const receiptDate = requireDate(input.receipt_date);
	const amount = Number(input.amount);
	if (!Number.isFinite(amount) || amount <= 0) throw new Error("amount must be a number greater than 0.");
	const benefit = String(input.benefit_type || "").trim();
	const claimType = String(input.claim_type || "").trim();
	const claimant = String(input.claimant || "").trim();
	if (!benefit || !claimType || !claimant) throw new Error("claimant, benefit_type, and claim_type are required.");
	const service = String(input.service_month || receiptDate.slice(0, 7));
	if (!/^\d{4}-\d{2}$/.test(service)) throw new Error("service_month must be YYYY-MM.");
	const [serviceYear, serviceMonth] = service.split("-").map(Number);
	const file = attachmentBytes(input.file_name, input.file_base64);
	const preview = {
		saved: false,
		needsConfirmation: true,
		claimant,
		receiptDate,
		service,
		benefit,
		claimType,
		location: String(input.location || ""),
		amount,
		remarks: String(input.remarks || "").slice(0, 500),
		attachment: file ? file.cleanName : "",
	};
	if (input.confirmed !== true) return preview;
	const { session, redactWith } = await signedSession(env);
	await openPortal(session, "tms");
	const emp = await employeeNumber(session);
	await openPortal(session, "ebc");
	const info = await postJson(session, "/TMS/CLMREC/GetEmpInfo", { EmpNbr: emp, RecDt: receiptDate });
	const inserted = await postForm(session, "/TMS/CLMREC/InsertCLMREC", {
		EMPNBR_N07: emp,
		EMPCAT: info.json?.EmpCat || "",
		CLMNTNAME_N07: claimant,
		CLMNTTY_N07: String(input.claimant_type || "Employee"),
		RECDT_N07: `/Date(${hkDateTimeMs(receiptDate, "00:00")})/`,
		BNFTY_N07: benefit,
		CLMTY_N07: claimType,
		LOC_N07: String(input.location || ""),
		CLMAMT_N07: String(amount),
		REMARKS_N07: preview.remarks,
		SERYR_N07: String(serviceYear),
		SERMTH_N07: String(serviceMonth),
		SERYRMTH: service,
	});
	const failed = inserted.status >= 400 || (inserted.json && inserted.json.Errors);
	const recordId = inserted.json?.RECID_N07 || inserted.json?.Data?.RECID_N07 || inserted.json?.Data?.[0]?.RECID_N07 || "";
	let attachment = null;
	if (!failed && file && recordId) {
		attachment = await uploadFile(session, "/TMS/CLMREC/SaveFile", { id: String(recordId) }, file);
	}
	return redactWith({
		saved: !failed,
		recordId: recordId || null,
		status: inserted.status,
		attachment,
		message: failed ? "EBC did not accept the medical claim." : "Medical claim was sent to Claim Record.",
		echo: preview,
	});
}

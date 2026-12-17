import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { canonicalCompletedAt } from '../src/mcp.js';
import { clockAttachmentName, finalTimeField, hkDateTimeMs, jpegToPdf, tmsDateText, tmsErrorText } from '../src/hkhrc-tasks.js';

const MCP = 'mcp-test-token-ok';
const GIT = 'github-data-token-ok-0123456789';
const ENV = { MYVAULT_MCP_TOKEN: MCP, MYVAULT_DATA_TOKEN: GIT };
const vault = () => ({
	tasks: [
		{ id: 't1', description: 'WEEKLY EXCHANGE REPORT', company: 'MCL', planningMonth: '2026-11', scheduledDate: '2026-11-16', status: 'Not Started', docResult: 'keep', recurring: true },
		{ id: 't2', description: 'RMB EXCHANGE REPORT', company: 'MCL', planningMonth: '2026-11', scheduledDate: '2026-11-16', status: 'Not Started', docResult: '' },
	],
	chats: [{ id: 'c1', title: 'API', notes: 'sk-secret-do-not-leak' }],
});
function encode(value) {
	return btoa(unescape(encodeURIComponent(JSON.stringify(value))));
}
function request(method, params, { token = MCP, id = 1 } = {}) {
	return new Request('https://worker.test/mcp', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
		body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
	});
}
const HR_ENV = { ...ENV, HKHRC_EMAIL: 'person@example.com', HKHRC_PASSWORD: 'pw-do-not-leak' };
const TINY_JPEG_B64 = btoa(String.fromCharCode(...Uint8Array.from([
	0xff, 0xd8,
	0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
	0xff, 0xd9,
])));
function tmsHarness(row, updateResponse) {
	const seen = [];
	const fetchMock = vi.fn(async (url, options = {}) => {
		const target = String(url);
		const method = options.method || 'GET';
		const entry = { target, method, body: '' };
		if (options.body instanceof URLSearchParams) entry.body = options.body.toString();
		else if (typeof options.body === 'string') entry.body = options.body;
		else if (options.body && typeof options.body.get === 'function') {
			const file = options.body.get('files');
			entry.fileName = file && file.name;
			entry.clnDt = options.body.get('ClnDt');
			entry.emp = options.body.get('EmpNbr');
			if (file && file.arrayBuffer) {
				const bytes = new Uint8Array(await file.arrayBuffer());
				entry.pdf = String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-';
			}
		}
		seen.push(entry);
		if (target.includes('/Identity/Account/Login') && method !== 'POST') {
			return new Response('<input name="__RequestVerificationToken" type="hidden" value="token-123" />', { status: 200 });
		}
		if (method === 'POST' && target.includes('/Identity/Account/Login')) {
			return new Response(null, { status: 302, headers: { location: '/hkhrc' } });
		}
		if (target.includes('GetTMSRedirectUrl')) return Response.json({ url: 'https://apps.meyer-mhk.com/tms/Account/signinwithtoken' });
		if (target.includes('ReadCal')) return Response.json([row]);
		if (target.includes('UpdateCal')) return updateResponse || Response.json({});
		if (target.includes('SaveFile')) return new Response('ok', { status: 200 });
		if (target.includes('/TMS/ADJEMPCLN/')) return new Response('<input id="EMPNBR_M10" value="M0097" />', { status: 200 });
		return new Response('<html><title>Home page - HRC</title></html>', { status: 200 });
	});
	return { seen, fetchMock };
}
async function revise(args) {
	const response = await worker.fetch(request('tools/call', { name: 'hkhrc_revise_time', arguments: args }), HR_ENV);
	const body = await response.json();
	const text = body.result.content[0].text;
	return { body, text, payload: body.result.isError ? null : JSON.parse(text) };
}
function githubFile(body = vault(), sha = 'sha-1') {
	return Response.json({ sha, content: encode(body), encoding: 'base64' });
}
afterEach(() => vi.unstubAllGlobals());

describe('MyVault MCP', () => {
	it('rejects a missing or wrong bearer token', async () => {
		const open = await worker.fetch(request('initialize', { protocolVersion: '2025-03-26' }, { token: '' }), ENV);
		expect(open.status).toBe(401);
		const wrong = await worker.fetch(request('tools/list', {}, { token: 'wrong-token-value' }), ENV);
		expect(wrong.status).toBe(401);
		expect(JSON.stringify(await wrong.json())).not.toContain(MCP);
	});

	it('lists tools and returns tasks without chat notes', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(githubFile()));
		const listed = await worker.fetch(request('tools/list'), ENV);
		expect(listed.status).toBe(200);
		const tools = (await listed.json()).result.tools;
		const names = tools.map((tool) => tool.name);
		expect(names).toEqual(['list_monthly_tasks', 'complete_monthly_task', 'reopen_monthly_task', 'hkhrc_login', 'hkhrc_clock_day', 'hkhrc_revise_time', 'hkhrc_claim_choices', 'hkhrc_medical_claim', 'hkhrc_get_page']);
		const revise = tools.find((tool) => tool.name === 'hkhrc_revise_time');
		expect(revise.inputSchema.required).toEqual(['date']);
		expect(revise.inputSchema.properties.in_time.description).toContain('FT1');
		expect(revise.inputSchema.properties.out_time.description).toContain('FT6');
		expect(revise.description).toContain('in_time and out_time');
		const response = await worker.fetch(request('tools/call', { name: 'list_monthly_tasks', arguments: { scope: 'open', query: 'exchange' } }), ENV);
		const payload = JSON.parse((await response.json()).result.content[0].text);
		expect(payload.count).toBe(2);
		expect(payload.tasks[0].description).toBe('WEEKLY EXCHANGE REPORT');
		expect(JSON.stringify(payload)).not.toContain('sk-secret');
	});

	it('writes a named Hong Kong completion time and keeps the rest of the vault', async () => {
		const puts = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url, options = {}) => {
				if (options.method === 'PUT') {
					puts.push(JSON.parse(options.body));
					return Response.json({ commit: { sha: 'sha-2' } });
				}
				expect(options.headers.Authorization).toBe(`Bearer ${GIT}`);
				return githubFile();
			}),
		);
		const response = await worker.fetch(
			request('tools/call', {
				name: 'complete_monthly_task',
				arguments: { description: 'weekly exchange report', completed_at: '2026-11-16T09:16', note: 'filed' },
			}),
			ENV,
		);
		const body = await response.json();
		expect(body.result.isError).toBe(false);
		const payload = JSON.parse(body.result.content[0].text);
		expect(payload.saved).toBe(true);
		expect(payload.task.completedAt).toBe('2026-11-16T01:16:00.000Z');
		expect(payload.task.completedAtHongKong).toBe('2026-11-16 09:16 HKT');
		const saved = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(puts[0].content), (char) => char.charCodeAt(0))));
		expect(saved.tasks[0].status).toBe('Completed');
		expect(saved.tasks[0].docResult).toBe('keep\nfiled');
		expect(saved.tasks[0].recurring).toBe(true);
		expect(saved.tasks[1].status).toBe('Not Started');
		expect(saved.chats[0].notes).toBe('sk-secret-do-not-leak');
		expect(JSON.stringify(payload)).not.toContain('sk-secret');
		expect(puts[0].message).toContain('2026-11-16 09:16 HKT');
	});

	it('does not accept a date without a time', () => {
		expect(() => canonicalCompletedAt('2026-11-16')).toThrow(/hour and minute/);
	});

	it('rejects an HR path outside /hkhrc before any request', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const response = await worker.fetch(
			request('tools/call', { name: 'hkhrc_get_page', arguments: { path: 'https://evil.example/hkhrc' } }),
			{ ...ENV, HKHRC_EMAIL: 'person@example.com', HKHRC_PASSWORD: 'pw-do-not-leak' },
		);
		const body = await response.json();
		expect(body.result.isError).toBe(true);
		expect(body.result.content[0].text).toContain('Path must stay under /hkhrc');
		expect(body.result.content[0].text).not.toContain('pw-do-not-leak');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('signs in to HR Connect and hides the password', async () => {
		const password = 'pw-do-not-leak';
		const seen = [];
		vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
			seen.push({ url: String(url), method: options.method || 'GET', body: options.body ? String(options.body) : '' });
			if (String(url).includes('/Identity/Account/Login') && options.method !== 'POST') {
				return new Response('<html><head><title>HR Connect | Sign In</title></head><body><input name="__RequestVerificationToken" type="hidden" value="token-123" />Sign in to your employee portal</body></html>', {
					status: 200,
					headers: { 'content-type': 'text/html', 'set-cookie': 'antiforgery=abc; path=/hkhrc' },
				});
			}
			if (options.method === 'POST') {
				return new Response(null, { status: 302, headers: { location: '/hkhrc', 'set-cookie': 'auth=session; path=/hkhrc' } });
			}
			return new Response('<html><head><title>Home page - HRC</title></head><body>MAN KA HO, ANTHONY</body></html>', {
				status: 200,
				headers: { 'content-type': 'text/html' },
			});
		}));
		const response = await worker.fetch(
			request('tools/call', { name: 'hkhrc_login', arguments: {} }),
			{ ...ENV, HKHRC_EMAIL: 'person@example.com', HKHRC_PASSWORD: password },
		);
		const body = await response.json();
		expect(body.result.isError).toBe(false);
		const payload = JSON.parse(body.result.content[0].text);
		expect(payload.ok).toBe(true);
		expect(payload.title).toBe('Home page - HRC');
		expect(payload.path).toBe('/hkhrc');
		expect(body.result.content[0].text).not.toContain(password);
		expect(seen.some((call) => call.method === 'POST' && call.body.includes('Input.Password=pw-do-not-leak'))).toBe(true);
		expect(seen.some((call) => call.method === 'POST' && call.body.includes('__RequestVerificationToken=token-123'))).toBe(true);
	});

	it('previews a medical claim without calling the site', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const response = await worker.fetch(
			request('tools/call', {
				name: 'hkhrc_medical_claim',
				arguments: {
					claimant: 'MAN KA HO, ANTHONY',
					receipt_date: '2026-12-02',
					benefit_type: 'MED',
					claim_type: 'GP',
					amount: 180,
					confirmed: false,
				},
			}),
			{ ...ENV, HKHRC_EMAIL: 'person@example.com', HKHRC_PASSWORD: 'pw-do-not-leak' },
		);
		const body = await response.json();
		const payload = JSON.parse(body.result.content[0].text);
		expect(payload.saved).toBe(false);
		expect(payload.needsConfirmation).toBe(true);
		expect(payload.amount).toBe(180);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('rejects a clock time that is not HH:mm before any request', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const response = await worker.fetch(
			request('tools/call', {
				name: 'hkhrc_revise_time',
				arguments: { date: '2026-12-02', direction: 'in', time: '9am', confirmed: true },
			}),
			{ ...ENV, HKHRC_EMAIL: 'person@example.com', HKHRC_PASSWORD: 'pw-do-not-leak' },
		);
		const body = await response.json();
		expect(body.result.isError).toBe(true);
		expect(body.result.content[0].text).toContain('HH:mm');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('previews a final-time change and does not post it', async () => {
		const dayMs = hkDateTimeMs('2026-12-02', '00:00');
		const seen = [];
		vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
			const target = String(url);
			const method = options.method || 'GET';
			seen.push({ target, method, body: options.body ? String(options.body) : '' });
			if (target.includes('/Identity/Account/Login') && method !== 'POST') {
				return new Response('<input name="__RequestVerificationToken" type="hidden" value="token-123" />', { status: 200 });
			}
			if (method === 'POST' && target.includes('/Identity/Account/Login')) {
				return new Response(null, { status: 302, headers: { location: '/hkhrc' } });
			}
			if (target.includes('GetTMSRedirectUrl')) {
				return Response.json({ url: 'https://apps.meyer-mhk.com/tms/Account/signinwithtoken' });
			}
			if (target.includes('ReadCal')) {
				const outMs = hkDateTimeMs('2026-12-02', '18:00');
				return Response.json([{ TaskID: 7, ClnDt: `/Date(${dayMs})/`, In: '09:00', Out: '', PT1: null, FT1: null, FT6: `/Date(${outMs})/`, PT2: null, FT2: null, ST1: null, ST2: null }]);
			}
			if (target.includes('/TMS/ADJEMPCLN/')) {
				return new Response('<input id="EMPNBR_M10" value="M0097" />', { status: 200 });
			}
			return new Response('<html><title>Home page - HRC</title></html>', { status: 200 });
		}));
		const response = await worker.fetch(
			request('tools/call', {
				name: 'hkhrc_revise_time',
				arguments: { date: '2026-12-02', direction: 'in', time: '09:05', confirmed: false },
			}),
			{ ...ENV, HKHRC_EMAIL: 'person@example.com', HKHRC_PASSWORD: 'pw-do-not-leak' },
		);
		const body = await response.json();
		const payload = JSON.parse(body.result.content[0].text);
		expect(body.result.isError).toBe(false);
		expect(payload.saved).toBe(false);
		expect(payload.needsConfirmation).toBe(true);
		expect(payload.proposed.finalIn).toBe('09:05');
		expect(payload.proposed.finalOut).toBe('18:00');
		expect(payload.inTime).toBe('09:05');
		expect(payload.outTime).toBe('');
		expect(payload.finalFields).toEqual(['FT1']);
		expect(seen.some((call) => call.target.includes('UpdateCal'))).toBe(false);
	});

	it('formats TMS dates and quotes the binder error', () => {
		expect(tmsDateText(hkDateTimeMs('2026-11-27', '09:09'))).toBe('11/27/2026 9:09:00 AM');
		expect(finalTimeField('out')).toBe('FT6');
		expect(clockAttachmentName('M0097', '2026-11-27', 'in')).toBe('M0097_20261127_IN.pdf');
		const text = tmsErrorText({
			Errors: {
				ClnDt: { errors: ["The value '/Date(1795708800000)/' is not valid for Date."] },
				'': { errors: ['The Date is locked !'] },
			},
		});
		expect(text).toContain("is not valid for Date.");
		expect(text).toContain('The Date is locked !');
		expect(tmsErrorText({ Errors: [] })).toBe('');
	});

	it('previews both final times on a blank day and does not post', async () => {
		const dayMs = hkDateTimeMs('2026-11-27', '00:00');
		const jpeg = Uint8Array.from([
			0xff, 0xd8,
			0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
			0xff, 0xd9,
		]);
		const photo = btoa(String.fromCharCode(...jpeg));
		const { seen, fetchMock } = tmsHarness({ TaskID: 7, ClnDt: `/Date(${dayMs})/`, LvCd: 'ABS', FT1: null, FT6: null });
		vi.stubGlobal('fetch', fetchMock);
		const { body, payload } = await revise({
			date: '2026-11-27',
			in_time: '09:09',
			out_time: '17:53',
			confirmed: false,
			files: [
				{ direction: 'in', file_name: 'in.jpg', file_base64: photo },
				{ direction: 'out', file_name: 'out.jpg', file_base64: photo },
			],
		});
		expect(body.result.isError).toBe(false);
		expect(payload.saved).toBe(false);
		expect(payload.needsConfirmation).toBe(true);
		expect(payload.proposed.finalIn).toBe('09:09');
		expect(payload.proposed.finalOut).toBe('17:53');
		expect(payload.inTime).toBe('09:09');
		expect(payload.outTime).toBe('17:53');
		expect(payload.finalFields).toEqual(['FT1', 'FT6']);
		expect(payload.attachments).toEqual(['M0097_20261127_IN.pdf', 'M0097_20261127_OUT.pdf']);
		expect(seen.some((call) => call.target.includes('UpdateCal'))).toBe(false);
		expect(seen.some((call) => call.target.includes('SaveFile'))).toBe(false);
	});

	it('posts FT1 and FT6 together and uploads photos only after UpdateCal succeeds', async () => {
		const jpeg = Uint8Array.from([
			0xff, 0xd8,
			0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
			0xff, 0xd9,
		]);
		const pdf = jpegToPdf(jpeg);
		expect(String.fromCharCode(...pdf.slice(0, 5))).toBe('%PDF-');
		const dayMs = hkDateTimeMs('2026-11-27', '00:00');
		const photo = btoa(String.fromCharCode(...jpeg));
		const { seen, fetchMock } = tmsHarness({ TaskID: 7, ClnDt: `/Date(${dayMs})/`, LvCd: 'ABS', FT1: null, FT6: null, ST1: `/Date(${dayMs})/` });
		vi.stubGlobal('fetch', fetchMock);
		const { payload } = await revise({
			date: '2026-11-27',
			in_time: '09:09',
			out_time: '17:53',
			confirmed: true,
			files: [
				{ direction: 'in', file_name: 'in.jpg', file_base64: photo },
				{ direction: 'out', file_name: 'out.jpg', file_base64: photo },
			],
		});
		const update = seen.find((call) => call.target.includes('UpdateCal'));
		const uploads = seen.filter((call) => call.target.includes('SaveFile'));
		expect(payload.saved).toBe(true);
		expect(payload.updateCal.ok).toBe(true);
		expect(payload.attachmentsUploaded).toBe(true);
		expect(payload.finalFields).toEqual(['FT1', 'FT6']);
		expect(update.body).toContain('FT1=11%2F27%2F2026+9%3A09%3A00+AM');
		expect(update.body).toContain('FT6=11%2F27%2F2026+5%3A53%3A00+PM');
		expect(update.body).toContain('FTUpd=1');
		expect(update.body).toContain('UpdFT=1');
		expect(update.body).toContain('UpdWP=0');
		expect(update.body).not.toContain('%2FDate(');
		expect(uploads.map((call) => call.fileName)).toEqual(['M0097_20261127_IN.pdf', 'M0097_20261127_OUT.pdf']);
		expect(uploads.every((call) => call.pdf && call.clnDt === '2026/11/27' && call.emp === 'M0097')).toBe(true);
		expect(seen.findIndex((call) => call.target.includes('SaveFile'))).toBeGreaterThan(seen.findIndex((call) => call.target.includes('UpdateCal')));
	});

	it('does not upload photos when UpdateCal rejects the paired final times', async () => {
		const dayMs = hkDateTimeMs('2026-11-27', '00:00');
		const { seen, fetchMock } = tmsHarness(
			{ TaskID: 7, ClnDt: `/Date(${dayMs})/`, LvCd: 'ABS', FT1: null, FT6: null },
			Response.json({ Errors: { FT6: { errors: ['The Date is locked !'] } } }),
		);
		vi.stubGlobal('fetch', fetchMock);
		const { payload } = await revise({
			date: '2026-11-27',
			in_time: '09:09',
			out_time: '17:53',
			confirmed: true,
			files: [
				{ direction: 'in', file_name: 'in.jpg', file_base64: TINY_JPEG_B64 },
				{ direction: 'out', file_name: 'out.jpg', file_base64: TINY_JPEG_B64 },
			],
		});
		expect(payload.saved).toBe(false);
		expect(payload.updateCal.posted).toBe(true);
		expect(payload.updateCal.ok).toBe(false);
		expect(payload.attachmentsUploaded).toBe(false);
		expect(payload.attachments).toEqual([]);
		expect(payload.errors).toContain('The Date is locked !');
		expect(payload.message).toContain('Attachments were not uploaded.');
		expect(seen.some((call) => call.target.includes('SaveFile'))).toBe(false);
	});

	it('keeps a single slot when the other final time is already saved', async () => {
		const dayMs = hkDateTimeMs('2026-11-27', '00:00');
		const row = {
			TaskID: 7,
			ClnDt: `/Date(${dayMs})/`,
			FT1: `/Date(${hkDateTimeMs('2026-11-27', '09:09')})/`,
			FT6: `/Date(${hkDateTimeMs('2026-11-27', '18:00')})/`,
		};
		const { seen, fetchMock } = tmsHarness(row);
		vi.stubGlobal('fetch', fetchMock);
		const { payload } = await revise({
			date: '2026-11-27',
			direction: 'out',
			time: '17:53',
			confirmed: true,
		});
		const update = seen.find((call) => call.target.includes('UpdateCal'));
		expect(payload.saved).toBe(true);
		expect(payload.finalField).toBe('FT6');
		expect(payload.finalFields).toEqual(['FT6']);
		expect(payload.inTime).toBe('');
		expect(payload.outTime).toBe('17:53');
		expect(update.body).toContain('FT1=11%2F27%2F2026+9%3A09%3A00+AM');
		expect(update.body).toContain('FT6=11%2F27%2F2026+5%3A53%3A00+PM');
		expect(seen.some((call) => call.target.includes('SaveFile'))).toBe(false);
	});

	it('refuses a single final time when the day would still have a blank slot', async () => {
		const dayMs = hkDateTimeMs('2026-11-27', '00:00');
		const { seen, fetchMock } = tmsHarness({ TaskID: 7, ClnDt: `/Date(${dayMs})/`, LvCd: 'ABS', FT1: null, FT6: null });
		vi.stubGlobal('fetch', fetchMock);
		const { body, payload } = await revise({
			date: '2026-11-27',
			direction: 'out',
			time: '17:53',
			confirmed: true,
			files: [{ direction: 'out', file_name: 'out.jpg', file_base64: TINY_JPEG_B64 }],
		});
		expect(body.result.isError).toBe(false);
		expect(payload.saved).toBe(false);
		expect(payload.posted).toBe(false);
		expect(payload.errors).toBe('TMS requires both in_time (FT1) and out_time (FT6) on a blank day.');
		expect(payload.updateCal.posted).toBe(false);
		expect(payload.attachmentsUploaded).toBe(false);
		expect(seen.some((call) => call.target.includes('UpdateCal'))).toBe(false);
		expect(seen.some((call) => call.target.includes('SaveFile'))).toBe(false);
	});

	it('rejects a revise call that names no time before any request', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const response = await worker.fetch(
			request('tools/call', { name: 'hkhrc_revise_time', arguments: { date: '2026-11-27', confirmed: true } }),
			{ ...ENV, HKHRC_EMAIL: 'person@example.com', HKHRC_PASSWORD: 'pw-do-not-leak' },
		);
		const body = await response.json();
		expect(body.result.isError).toBe(true);
		expect(body.result.content[0].text).toContain('in_time');
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

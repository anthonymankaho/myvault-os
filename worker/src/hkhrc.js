// Read-only Meyer HR Connect client for the Grok bot.
// Credentials come from Worker secrets. They are never returned.

const BASE = "https://apps.meyer-mhk.com";
const LOGIN_URL = `${BASE}/hkhrc/Identity/Account/Login?ReturnUrl=%2Fhkhrc`;

function credentials(env) {
	const email = typeof env?.HKHRC_EMAIL === "string" ? env.HKHRC_EMAIL.trim() : "";
	const password = typeof env?.HKHRC_PASSWORD === "string" ? env.HKHRC_PASSWORD : "";
	if (!email || !password) throw new Error("HKHRC_EMAIL and HKHRC_PASSWORD are not configured on the Worker.");
	return { email, password };
}

export function safeHkhrcUrl(path) {
	if (typeof path !== "string" || path.length === 0 || path.length > 500) {
		throw new Error("Path must be a short string beginning with /hkhrc.");
	}
	if (path.includes("\\") || path.includes("..") || path.includes("://")) {
		throw new Error("Path must stay under /hkhrc.");
	}
	const url = new URL(path, BASE);
	if (url.origin !== BASE || !(url.pathname === "/hkhrc" || url.pathname.startsWith("/hkhrc/"))) {
		throw new Error("Path must stay under /hkhrc.");
	}
	return url;
}

function storeCookies(jar, response) {
	const lines = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
	for (const line of lines) {
		const pair = String(line).split(";")[0];
		const eq = pair.indexOf("=");
		if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
	}
}

function cookieHeader(jar) {
	return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

function hiddenToken(html) {
	const tag = String(html).match(/<input[^>]*name="__RequestVerificationToken"[^>]*>/i);
	const value = tag && tag[0].match(/value="([^"]+)"/i);
	if (!value) throw new Error("Antiforgery token not found on the login page.");
	return value[1];
}

function pageTitle(html) {
	const match = String(html).match(/<title>([^<]*)<\/title>/i);
	return match ? match[1].trim() : "";
}

function textExcerpt(html) {
	return String(html)
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 4000);
}

function isLoginPage(html, url) {
	const path = url ? url.pathname.toLowerCase() : "";
	return path.includes("/identity/account/login") || /Sign in to your employee portal/i.test(html);
}

function redact(value, secrets) {
	let text = JSON.stringify(value);
	for (const secret of secrets) {
		if (typeof secret === "string" && secret.length >= 4) text = text.split(secret).join("[redacted]");
	}
	return JSON.parse(text);
}

function createSession() {
	const jar = new Map();
	async function request(url, options = {}) {
		const target = new URL(url, BASE);
		const headers = new Headers(options.headers || {});
		const cookie = cookieHeader(jar);
		if (cookie) headers.set("cookie", cookie);
		const response = await fetch(target, { ...options, headers, redirect: "manual" });
		storeCookies(jar, response);
		return { response, url: target };
	}
	async function follow(result, limit = 5) {
		let current = result;
		for (let hop = 0; hop < limit; hop += 1) {
			if (current.response.status < 300 || current.response.status >= 400) return current;
			const location = current.response.headers.get("location");
			if (!location) return current;
			const next = new URL(location, current.url);
			if (next.origin !== BASE) return current;
			current = await request(next);
		}
		return current;
	}
	async function signIn(email, password) {
		jar.clear();
		const page = await follow(await request(LOGIN_URL));
		const html = await page.response.text();
		const body = new URLSearchParams({
			"Input.Email": email,
			"Input.Password": password,
			"Input.RememberMe": "false",
			__RequestVerificationToken: hiddenToken(html),
		});
		const posted = await request(LOGIN_URL, {
			method: "POST",
			headers: {
				"content-type": "application/x-www-form-urlencoded",
				origin: BASE,
				referer: LOGIN_URL,
			},
			body,
		});
		const landed = await follow(posted);
		const landedHtml = await landed.response.text();
		return {
			ok: posted.response.status >= 300 && posted.response.status < 400 && !isLoginPage(landedHtml, landed.url),
			status: landed.response.status,
			title: pageTitle(landedHtml),
			path: landed.url.pathname,
		};
	}
	return { request, follow, signIn };
}

export async function signedSession(env) {
	const creds = credentials(env);
	const session = createSession();
	const signed = await session.signIn(creds.email, creds.password);
	if (!signed.ok) throw new Error("HR Connect sign-in failed.");
	return { session, redactWith: (value) => redact(value, [creds.email, creds.password]) };
}

export async function hkhrcLogin(env) {
	const { email, password } = credentials(env);
	const session = createSession();
	return redact(await session.signIn(email, password), [email, password]);
}

export async function hkhrcGetPage(env, path) {
	const target = safeHkhrcUrl(path);
	const { email, password } = credentials(env);
	const session = createSession();
	let result = await session.follow(await session.request(target));
	let html = await result.response.text();
	if (isLoginPage(html, result.url)) {
		const signedIn = await session.signIn(email, password);
		if (!signedIn.ok) return redact(signedIn, [email, password]);
		result = await session.follow(await session.request(target));
		html = await result.response.text();
	}
	return redact({
		status: result.response.status,
		path: result.url.pathname,
		title: pageTitle(html),
		signedOut: isLoginPage(html, result.url),
		excerpt: textExcerpt(html),
	}, [email, password]);
}

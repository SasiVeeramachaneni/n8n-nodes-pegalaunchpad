import type {
	IExecuteFunctions,
	IHookFunctions,
	ILoadOptionsFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	IDataObject,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

/**
 * Normalizes an ETag value for use in an If-Match header.
 *
 * Pega DX API returns weak ETags in the format `w/"2"` (lowercase prefix).
 * The Pega API also expects the If-Match header to use the same lowercase
 * `w/` prefix. Uppercase `W/` (per RFC 7232) is NOT accepted by Pega.
 *
 * This function trims surrounding whitespace and normalises an uppercase
 * `W/` prefix to the Pega-expected lowercase `w/`.
 *
 * Examples:
 *   w/"2"     → w/"2"     (already lowercase, Pega-native format)
 *   W/"3"     → w/"3"     (uppercase → lowercase for Pega compatibility)
 *   w/"123"   → w/"123"   (multi-digit, already lowercase)
 *   W/"123"   → w/"123"   (multi-digit uppercase → lowercase)
 */
export function normalizeETagForIfMatch(etag: string): string {
	const trimmed = etag.trim();
	if (trimmed.startsWith('W/')) {
		return `w/${trimmed.slice(2)}`;
	}
	return trimmed;
}

export interface IPegaApiResponse {
	body: IDataObject;
	headers: IDataObject;
}

// ---------------------------------------------------------------------------
//  Internal helpers for pegaLaunchpadApiRequest
// ---------------------------------------------------------------------------

/** Build the full request URL from baseUrl + endpoint. */
function buildRequestUrl(baseUrl: string, endpoint: string): string {
	const cleanBaseUrl = baseUrl.replace(/\/$/, '');
	const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
	return `${cleanBaseUrl}${cleanEndpoint}`;
}

/**
 * Extract only JSON-safe header values from a raw headers object.
 * Avoids circular references from Node.js HTTP agent/socket objects.
 */
function sanitizeHeaders(raw: Record<string, unknown>): IDataObject {
	const safe: IDataObject = {};
	for (const [key, value] of Object.entries(raw)) {
		if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
			safe[key] = value;
		} else if (Array.isArray(value)) {
			safe[key] = value.join(', ');
		}
	}
	return safe;
}

/**
 * Extract a safe response body from the OAuth2 response.
 *
 * Handles object bodies, JSON-string bodies, primitive bodies (number,
 * boolean), and missing bodies (e.g. 204 No Content).
 */
function sanitizeBody(response: Record<string, unknown>): IDataObject {
	const { body } = response;

	// Object body — the normal case
	if (body !== undefined && body !== null && typeof body === 'object') {
		return body as IDataObject;
	}

	// String body — attempt JSON parse
	if (typeof body === 'string') {
		try {
			return JSON.parse(body) as IDataObject;
		} catch {
			return { rawBody: body } as IDataObject;
		}
	}

	// Primitive body (number, boolean) — preserve the actual value
	if (body !== undefined && body !== null) {
		return { value: body } as IDataObject;
	}

	// No body (e.g. 204 No Content)
	return {} as IDataObject;
}

/** Build a safe error object from a raw HTTP error (may contain circular refs). */
function buildSafeError(error: unknown): Record<string, unknown> {
	const rawError = error as Record<string, unknown>;
	const safeError: Record<string, unknown> = {
		message: rawError.message ?? 'Unknown error',
		statusCode: rawError.statusCode ?? rawError.status,
	};

	if (rawError.httpCode) {
		safeError.httpCode = rawError.httpCode;
	}

	const errResp = rawError.response as Record<string, unknown> | undefined;
	if (!errResp) return safeError;

	safeError.statusCode = safeError.statusCode ?? errResp.statusCode;

	if (typeof errResp.body === 'string') {
		try {
			safeError.body = JSON.parse(errResp.body);
		} catch {
			safeError.body = errResp.body;
		}
		return safeError;
	}

	if (typeof errResp.body === 'object' && errResp.body !== null) {
		try {
			safeError.body = JSON.parse(JSON.stringify(errResp.body));
		} catch {
			safeError.body = { error: String(errResp.body) };
		}
	}

	return safeError;
}

// ---------------------------------------------------------------------------
//  Main API request function
// ---------------------------------------------------------------------------

/**
 * Make an authenticated request to the Pega Launchpad DX API.
 *
 * Note: Authorization for individual resource IDs (caseId, attachmentId, etc.)
 * is enforced server-side by the Pega API using the OAuth2 token's scopes and
 * the authenticated user's access rights. The n8n node does not perform
 * client-side authorization checks — this is the standard pattern for all
 * n8n integration nodes.
 *
 * @param requestOverrides - Additional request options (e.g. custom headers
 *   like If-Match) that are deep-merged with the defaults.
 */
export async function pegaLaunchpadApiRequest(
	this: IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions,
	method: IHttpRequestMethods,
	endpoint: string,
	body: IDataObject = {},
	qs: IDataObject = {},
	requestOverrides: IDataObject = {},
): Promise<IPegaApiResponse> {
	const baseUrl = this.getNodeParameter('baseUrl', 0) as string;
	if (!baseUrl) {
		throw new NodeApiError(this.getNode(), { message: 'Base URL is required' } as JsonObject);
	}

	const url = buildRequestUrl(baseUrl, endpoint);

	const options: IHttpRequestOptions = {
		method,
		url,
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json',
		},
		json: true,
		returnFullResponse: true,
	};

	if (Object.keys(body).length) {
		options.body = body;
	}

	if (Object.keys(qs).length) {
		options.qs = qs;
	}

	// Deep-merge headers so custom headers (e.g. If-Match) are added
	// alongside the defaults rather than replacing them.
	if (requestOverrides.headers) {
		options.headers = { ...options.headers, ...(requestOverrides.headers as IDataObject) };
	}
	for (const [key, value] of Object.entries(requestOverrides)) {
		if (key !== 'headers') {
			(options as unknown as Record<string, unknown>)[key] = value;
		}
	}

	this.logger.debug(`Pega Launchpad API Request: ${method} ${url}`);

	try {
		const response = await this.helpers.httpRequestWithAuthentication.call(this, 'pegalaunchpadOAuth2Api', options);
		return {
			body: sanitizeBody(response as Record<string, unknown>),
			headers: sanitizeHeaders((response.headers ?? {}) as Record<string, unknown>),
		};
	} catch (error) {
		throw new NodeApiError(this.getNode(), buildSafeError(error) as JsonObject);
	}
}

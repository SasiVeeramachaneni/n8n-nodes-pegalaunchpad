import type {
	IExecuteFunctions,
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import type { IPegaApiResponse } from './GenericFunctions';
import { pegaLaunchpadApiRequest, normalizeETagForIfMatch } from './GenericFunctions';
import { caseOperations, caseFields } from './CaseDescription';
import { attachmentOperations, attachmentFields } from './AttachmentDescription';
import { pulseOperations, pulseFields } from './PulseDescription';
import { assignmentOperations, assignmentFields } from './AssignmentDescription';
import { userOperations, userFields } from './UserDescription';
import { agentOperations, agentFields } from './AgentDescription';

// ---------------------------------------------------------------------------
//  Shared utility helpers (extracted to reduce nesting in execute())
// ---------------------------------------------------------------------------

/** Parse a JSON string parameter, throwing a NodeOperationError on invalid JSON. */
function parseJsonContent(
	ctx: IExecuteFunctions,
	value: string,
	fieldLabel: string,
	itemIndex: number,
): IDataObject {
	if (!value) return {};
	try {
		return typeof value === 'string' ? JSON.parse(value) : value;
	} catch (error) {
		throw new NodeOperationError(
			ctx.getNode(),
			`Invalid JSON in ${fieldLabel}: ${(error as Error).message}`,
			{ itemIndex },
		);
	}
}

/** Build a select-fields array from a fields collection, falling back to defaults. */
function extractSelectFields(
	fieldsCollection: IDataObject,
	defaults: string[],
): Array<{ field: string }> {
	const selectFields: Array<{ field: string }> = [];
	if (fieldsCollection.fieldValues && Array.isArray(fieldsCollection.fieldValues)) {
		for (const fv of fieldsCollection.fieldValues as IDataObject[]) {
			const field = fv.field as string;
			if (field) selectFields.push({ field });
		}
	}
	if (selectFields.length === 0) {
		return defaults.map((f) => ({ field: f }));
	}
	return selectFields;
}

/** Extract only JSON-safe header values from a raw headers object. */
function extractSafeHeaders(raw: Record<string, unknown>): IDataObject {
	const headers: IDataObject = {};
	for (const [key, value] of Object.entries(raw)) {
		if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
			headers[key] = value;
		} else if (Array.isArray(value)) {
			headers[key] = value.join(', ');
		}
	}
	return headers;
}

/**
 * Normalise the body returned by `requestOAuth2` with
 * `resolveWithFullResponse: true` and `json: true`.
 * Different n8n versions may or may not wrap the parsed body.
 */
function extractResponseBody(
	fullResponse: IDataObject,
	...identityKeys: string[]
): IDataObject {
	if (
		fullResponse.body !== undefined &&
		typeof fullResponse.body === 'object' &&
		!Array.isArray(fullResponse.body)
	) {
		return fullResponse.body as IDataObject;
	}
	if (typeof fullResponse.body === 'string') {
		try {
			return JSON.parse(fullResponse.body as unknown as string) as IDataObject;
		} catch {
			return { rawBody: fullResponse.body } as IDataObject;
		}
	}
	// resolveWithFullResponse may have been ignored — check identity keys
	for (const key of identityKeys) {
		if (fullResponse[key]) return fullResponse;
	}
	return fullResponse;
}

// ---------------------------------------------------------------------------
//  Per-resource operation handlers
// ---------------------------------------------------------------------------

async function handleCase(
	ctx: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<IPegaApiResponse> {
	if (operation === 'create') {
		const caseTypeId = ctx.getNodeParameter('caseTypeId', i) as string;
		const processId = ctx.getNodeParameter('processId', i) as string;
		const content = ctx.getNodeParameter('content', i) as string;
		const parsedContent = parseJsonContent(ctx, content, 'Case Content', i);

		const body: IDataObject = {
			caseTypeID: caseTypeId,
			processID: processId,
			content: parsedContent,
		};

		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'POST',
			'/dx/api/application/v2/cases',
			body,
		);
		ctx.logger.debug(
			`Successfully created case with ID: ${(response.body.ID as string) || 'unknown'}`,
		);
		return response;
	}

	if (operation === 'get') {
		const caseId = ctx.getNodeParameter('caseId', i) as string;
		const lookupDataPage = ctx.getNodeParameter('lookupDataPage', i) as string;

		const body: IDataObject = { dataViewParameters: { ID: caseId } };
		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'POST',
			`/dx/api/application/v2/data_views/${lookupDataPage}`,
			body,
		);
		ctx.logger.debug(`Successfully retrieved case: ${caseId}`);
		return response;
	}

	if (operation === 'getMany') {
		const dataPageId = ctx.getNodeParameter('dataPageId', i) as string;
		const limit = ctx.getNodeParameter('limit', i) as number;
		const fieldsCollection = ctx.getNodeParameter('fields', i) as IDataObject;
		const additionalFields = ctx.getNodeParameter('additionalFields', i, {}) as IDataObject;

		const selectFields = extractSelectFields(fieldsCollection, [
			'Name', 'Status', 'BusinessID', 'Description', 'ID', '@class',
		]);

		const body: IDataObject = {
			query: {
				select: selectFields,
				distinctResultsOnly: additionalFields.distinctResultsOnly ?? true,
			},
			paging: {
				pageNumber: (additionalFields.pageNumber as number) || 1,
				pageSize: limit,
			},
			useExtendedTimeout: false,
		};

		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'POST',
			`/dx/api/application/v2/data_views/${dataPageId}`,
			body,
		);
		ctx.logger.debug(`Successfully retrieved case list from data page: ${dataPageId}`);
		return response;
	}

	if (operation === 'getAttachments') {
		const caseId = ctx.getNodeParameter('caseId', i) as string;
		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'GET',
			`/dx/api/application/v2/cases/${caseId}/attachments`,
		);
		ctx.logger.debug(`Successfully retrieved attachments for case: ${caseId}`);
		return response;
	}

	if (operation === 'getHistory') {
		const caseId = ctx.getNodeParameter('caseId', i) as string;
		const pageSize = ctx.getNodeParameter('pageSize', i) as number;
		const additionalFields = ctx.getNodeParameter('additionalFields', i, {}) as IDataObject;

		let selectFields: Array<{ field: string }> = [];
		if (additionalFields.fields && (additionalFields.fields as IDataObject).fieldValues) {
			const fieldValues = (additionalFields.fields as IDataObject).fieldValues as IDataObject[];
			for (const fv of fieldValues) {
				const field = fv.field as string;
				if (field) selectFields.push({ field });
			}
		}
		if (selectFields.length === 0) {
			selectFields = [
				{ field: 'CreateDateTime' },
				{ field: 'MessageText' },
				{ field: 'PerformerUserName' },
				{ field: 'ID' },
			];
		}

		const body: IDataObject = {
			dataViewParameters: { ObjectID: caseId },
			paging: {
				pageNumber: (additionalFields.pageNumber as number) || 1,
				pageSize,
			},
			query: { select: selectFields },
		};

		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'POST',
			'/dx/api/application/v2/data_views/ObjectHistory',
			body,
		);
		ctx.logger.debug(`Successfully retrieved history for case: ${caseId}`);
		return response;
	}

	if (operation === 'queryCases') {
		const dataPageName = ctx.getNodeParameter('dataPageName', i) as string;
		const pageSize = ctx.getNodeParameter('pageSize', i) as number;
		const fieldsCollection = ctx.getNodeParameter('fields', i) as IDataObject;
		const filter = ctx.getNodeParameter('filter', i, '{}') as string;
		const additionalFields = ctx.getNodeParameter('additionalFields', i, {}) as IDataObject;

		const selectFields = extractSelectFields(fieldsCollection, [
			'Name', 'Status', 'BusinessID', 'Description', 'ID', '@class',
		]);

		const query: IDataObject = {
			select: selectFields,
			distinctResultsOnly: additionalFields.distinctResultsOnly ?? false,
		};

		if (filter && filter !== '{}') {
			const parsedFilter = parseJsonContent(ctx, filter, 'filter', i);
			if (parsedFilter.logic && parsedFilter.filterConditions) {
				query.filter = parsedFilter;
			}
		}

		const body: IDataObject = {
			query,
			paging: {
				pageNumber: (additionalFields.pageNumber as number) || 1,
				pageSize,
			},
			useExtendedTimeout: (additionalFields.useExtendedTimeout as boolean) || false,
		};

		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'POST',
			`/dx/api/application/v2/data_views/${dataPageName}`,
			body,
		);
		ctx.logger.debug(`Successfully queried cases from data page: ${dataPageName}`);
		return response;
	}

	throw new NodeOperationError(ctx.getNode(), `Unsupported case operation: ${operation}`);
}

async function handleAttachment(
	ctx: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<IPegaApiResponse> {
	if (operation === 'get') {
		const attachmentId = ctx.getNodeParameter('attachmentId', i) as string;
		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'GET',
			`/dx/api/application/v2/attachments/${attachmentId}`,
		);
		ctx.logger.debug(`Successfully retrieved attachment: ${attachmentId}`);
		return response;
	}

	if (operation === 'delete') {
		const attachmentId = ctx.getNodeParameter('attachmentId', i) as string;
		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'DELETE',
			`/dx/api/application/v2/attachments/${attachmentId}`,
		);
		ctx.logger.debug(`Successfully deleted attachment: ${attachmentId}`);
		return response;
	}

	if (operation === 'linkToCase') {
		const caseId = ctx.getNodeParameter('caseId', i) as string;
		const attachmentId = ctx.getNodeParameter('attachmentId', i) as string;
		const additionalFields = ctx.getNodeParameter('additionalFields', i, {}) as IDataObject;

		const body: IDataObject = {
			attachments: [
				{
					type: (additionalFields.type as string) || 'File',
					category: (additionalFields.category as string) || 'File',
					ID: attachmentId,
				},
			],
		};

		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'POST',
			`/dx/api/application/v2/cases/${caseId}/attachments`,
			body,
		);
		ctx.logger.debug(`Successfully linked attachment ${attachmentId} to case: ${caseId}`);
		return response;
	}

	if (operation === 'upload') {
		return await handleAttachmentUpload(ctx, i);
	}

	throw new NodeOperationError(ctx.getNode(), `Unsupported attachment operation: ${operation}`);
}

async function handleAttachmentUpload(
	ctx: IExecuteFunctions,
	i: number,
): Promise<IPegaApiResponse> {
	const caseId = ctx.getNodeParameter('caseId', i) as string;
	const binaryPropertyName = ctx.getNodeParameter('binaryPropertyName', i) as string;
	const additionalFields = ctx.getNodeParameter('additionalFields', i, {}) as IDataObject;
	const appendUniqueIdToFileName =
		additionalFields.appendUniqueIdToFileName !== undefined
			? (additionalFields.appendUniqueIdToFileName as boolean)
			: true;
	const linkToCase =
		additionalFields.linkToCase !== undefined
			? (additionalFields.linkToCase as boolean)
			: true;

	const binaryData = ctx.helpers.assertBinaryData(i, binaryPropertyName);
	const binaryDataBuffer = await ctx.helpers.getBinaryDataBuffer(i, binaryPropertyName);

	const baseUrl = ctx.getNodeParameter('baseUrl', 0) as string;
	const cleanBaseUrl = baseUrl.replace(/\/$/, '');
	const url = `${cleanBaseUrl}/dx/api/application/v2/attachments/upload`;

	const formData = {
		appendUniqueIdToFileName: String(appendUniqueIdToFileName),
		contextID: caseId,
		file: {
			value: binaryDataBuffer,
			options: {
				filename: binaryData.fileName || 'file',
				contentType: binaryData.mimeType || 'application/octet-stream',
			},
		},
	};

	const options = {
		method: 'POST' as const,
		url,
		formData,
		headers: { Accept: 'application/json' },
		json: true,
		resolveWithFullResponse: true,
	};

	ctx.logger.debug(`Uploading file: ${binaryData.fileName} to case: ${caseId}`);
	const uploadFullResponse = (await ctx.helpers.requestOAuth2.call(
		ctx,
		'pegalaunchpadOAuth2Api',
		options,
	)) as IDataObject;

	const uploadBody = extractResponseBody(uploadFullResponse, 'ID');
	const uploadHeaders = extractSafeHeaders(
		(uploadFullResponse.headers ?? {}) as Record<string, unknown>,
	);

	ctx.logger.debug(
		`Successfully uploaded attachment: ${binaryData.fileName} to case: ${caseId}`,
	);

	if (!linkToCase || !uploadBody.ID) {
		return { body: uploadBody, headers: uploadHeaders };
	}

	// Step 2: Link the uploaded attachment to the case
	const attachmentType = (additionalFields.type as string) || 'File';
	const attachmentCategory = (additionalFields.category as string) || 'File';

	const linkBody: IDataObject = {
		attachments: [{ type: attachmentType, category: attachmentCategory, ID: uploadBody.ID }],
	};

	try {
		const linkResponse = await pegaLaunchpadApiRequest.call(
			ctx,
			'POST',
			`/dx/api/application/v2/cases/${caseId}/attachments`,
			linkBody,
		);
		return {
			body: { ...uploadBody, linkedToCase: true, linkResponse: linkResponse.body },
			headers: uploadHeaders,
		};
	} catch (linkError) {
		return {
			body: { ...uploadBody, linkedToCase: false, linkError: (linkError as Error).message },
			headers: uploadHeaders,
		};
	}
}

async function handlePulse(
	ctx: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<IPegaApiResponse> {
	if (operation === 'add') {
		const caseId = ctx.getNodeParameter('caseId', i) as string;
		const message = ctx.getNodeParameter('message', i) as string;
		const additionalFields = ctx.getNodeParameter('additionalFields', i, {}) as IDataObject;

		const body: IDataObject = {
			message,
			context: caseId,
			parentMessageId: (additionalFields.parentMessageId as string) || '',
		};

		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'POST',
			'/dx/api/application/v2/messages',
			body,
		);
		ctx.logger.debug(`Successfully added pulse message to case: ${caseId}`);
		return response;
	}

	if (operation === 'get') {
		const caseId = ctx.getNodeParameter('caseId', i) as string;
		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'GET',
			`/dx/api/application/v2/feeds/pyCaseFeed?filterFor=${caseId}`,
		);
		ctx.logger.debug(`Successfully retrieved pulse for case: ${caseId}`);
		return response;
	}

	if (operation === 'reply') {
		const caseId = ctx.getNodeParameter('caseId', i) as string;
		const parentMessageId = ctx.getNodeParameter('parentMessageId', i) as string;
		const message = ctx.getNodeParameter('message', i) as string;

		const body: IDataObject = { message, context: caseId, parentMessageId };
		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'POST',
			'/dx/api/application/v2/messages',
			body,
		);
		ctx.logger.debug(
			`Successfully replied to pulse message: ${parentMessageId} in case: ${caseId}`,
		);
		return response;
	}

	throw new NodeOperationError(ctx.getNode(), `Unsupported pulse operation: ${operation}`);
}

async function handleAssignment(
	ctx: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<IPegaApiResponse> {
	if (operation === 'get') {
		const assignmentId = ctx.getNodeParameter('assignmentId', i) as string;
		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'GET',
			`/dx/api/application/v2/assignments/${assignmentId}`,
		);
		ctx.logger.debug(`Successfully retrieved assignment: ${assignmentId}`);
		return response;
	}

	if (operation === 'performAction') {
		const assignmentId = ctx.getNodeParameter('assignmentId', i) as string;
		const actionName = ctx.getNodeParameter('actionName', i) as string;
		const ifMatch = normalizeETagForIfMatch(ctx.getNodeParameter('ifMatch', i) as string);
		const content = ctx.getNodeParameter('content', i) as string;
		const outcome = ctx.getNodeParameter('outcome', i, '') as string;

		const parsedContent = parseJsonContent(ctx, content, 'content field', i);

		const body: IDataObject = { content: parsedContent, pageInstructions: [] };

		let endpoint = `/dx/api/application/v2/assignments/${assignmentId}/actions/${actionName}`;
		if (outcome) {
			endpoint += `?outcome=${outcome}`;
		}

		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'PATCH',
			endpoint,
			body,
			{},
			{ headers: { 'If-Match': ifMatch } },
		);
		ctx.logger.debug(
			`Successfully performed action ${actionName} on assignment: ${assignmentId}`,
		);
		return response;
	}

	throw new NodeOperationError(ctx.getNode(), `Unsupported assignment operation: ${operation}`);
}

async function handleUser(
	ctx: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<IPegaApiResponse> {
	if (operation === 'createPersona') {
		const personaId = ctx.getNodeParameter('personaId', i) as string;
		const content = ctx.getNodeParameter('content', i, '{}') as string;
		const parsedContent = parseJsonContent(ctx, content, 'content field', i);

		const body: IDataObject = { objectTypeID: personaId, content: parsedContent };
		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'POST',
			'/dx/api/application/v2/objects',
			body,
		);
		ctx.logger.debug(`Successfully created persona: ${personaId}`);
		return response;
	}

	if (operation === 'getMany') {
		const dataPageName = ctx.getNodeParameter('dataPageName', i) as string;
		const limit = ctx.getNodeParameter('limit', i) as number;
		const fieldsCollection = ctx.getNodeParameter('fields', i) as IDataObject;
		const additionalFields = ctx.getNodeParameter('additionalFields', i, {}) as IDataObject;

		const selectFields = extractSelectFields(fieldsCollection, [
			'BusinessID', 'Name', 'Status', 'Description', 'ID', '@class',
		]);

		const body: IDataObject = {
			dataViewParameters: {},
			paging: {
				pageNumber: (additionalFields.pageNumber as number) || 1,
				pageSize: limit,
			},
			query: { select: selectFields },
		};

		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'POST',
			`/dx/api/application/v2/data_views/${dataPageName}`,
			body,
		);
		ctx.logger.debug(`Successfully retrieved users from data page: ${dataPageName}`);
		return response;
	}

	if (operation === 'markAsActive' || operation === 'markAsInactive') {
		const objectId = ctx.getNodeParameter('objectId', i) as string;
		const ifMatch = normalizeETagForIfMatch(ctx.getNodeParameter('ifMatch', i) as string);
		const reason = ctx.getNodeParameter('reason', i) as string;

		const actionName = operation === 'markAsActive' ? 'MarkAsActive' : 'MarkAsInactive';

		const body: IDataObject = {
			content: { ReasonForStatusUpdate: reason },
			pageInstructions: [],
		};

		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'PATCH',
			`/dx/api/application/v2/objects/${objectId}/actions/${actionName}`,
			body,
			{},
			{ headers: { 'If-Match': ifMatch } },
		);
		ctx.logger.debug(`Successfully marked user as ${operation === 'markAsActive' ? 'active' : 'inactive'}: ${objectId}`);
		return response;
	}

	throw new NodeOperationError(ctx.getNode(), `Unsupported user operation: ${operation}`);
}

async function handleAgent(
	ctx: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<IPegaApiResponse> {
	if (operation === 'initiateConversation') {
		return await handleAgentInitiateConversation(ctx, i);
	}

	if (operation === 'sendMessage') {
		return await handleAgentSendMessage(ctx, i);
	}

	if (operation === 'getFinalResponse') {
		const conversationId = ctx.getNodeParameter('conversationId', i) as string;
		const body: IDataObject = {
			dataViewParameters: { ConversationID: conversationId },
		};
		const response = await pegaLaunchpadApiRequest.call(
			ctx,
			'POST',
			'/dx/api/application/v2/data_views/GetAgentFinalResponse',
			body,
		);
		ctx.logger.debug(
			`Successfully retrieved final response for conversation: ${conversationId}`,
		);
		return response;
	}

	throw new NodeOperationError(ctx.getNode(), `Unsupported agent operation: ${operation}`);
}

async function handleAgentInitiateConversation(
	ctx: IExecuteFunctions,
	i: number,
): Promise<IPegaApiResponse> {
	const agentName = ctx.getNodeParameter('agentName', i) as string;
	const contextId = ctx.getNodeParameter('contextId', i) as string;
	const additionalFields = ctx.getNodeParameter('additionalFields', i, {}) as IDataObject;

	const executeStarterQuestion =
		additionalFields.executeStarterQuestion !== undefined
			? (additionalFields.executeStarterQuestion as boolean)
			: false;

	const payload = JSON.stringify({ contextID: contextId, executeStarterQuestion });
	const baseUrl = ctx.getNodeParameter('baseUrl', 0) as string;
	const cleanBaseUrl = baseUrl.replace(/\/$/, '');
	const url = `${cleanBaseUrl}/dx/api/application/v2/ai-agents/${encodeURIComponent(agentName)}/conversations`;

	const options = {
		method: 'POST' as const,
		url,
		headers: {
			Accept: 'application/json, text/plain, */*',
			'Content-Type': 'application/x-www-form-urlencoded',
		},
		body: payload,
		json: true,
		resolveWithFullResponse: true,
	};

	ctx.logger.debug(`Initiating agent conversation: ${agentName}`);
	const fullResponse = (await ctx.helpers.requestOAuth2.call(
		ctx,
		'pegalaunchpadOAuth2Api',
		options,
	)) as IDataObject;

	const agentBody = extractResponseBody(fullResponse, 'conversationID', 'ID');
	const agentHeaders = extractSafeHeaders(
		(fullResponse.headers ?? {}) as Record<string, unknown>,
	);

	ctx.logger.debug(`Successfully initiated agent conversation: ${agentName}`);
	return { body: agentBody, headers: agentHeaders };
}

async function handleAgentSendMessage(
	ctx: IExecuteFunctions,
	i: number,
): Promise<IPegaApiResponse> {
	const agentId = ctx.getNodeParameter('agentId', i) as string;
	const conversationId = ctx.getNodeParameter('conversationId', i) as string;
	const request = ctx.getNodeParameter('request', i) as string;

	const payload = JSON.stringify({ request });
	const baseUrl = ctx.getNodeParameter('baseUrl', 0) as string;
	const cleanBaseUrl = baseUrl.replace(/\/$/, '');
	const url = `${cleanBaseUrl}/dx/api/application/v2/ai-agents/${encodeURIComponent(agentId)}/conversations/${encodeURIComponent(conversationId)}`;

	const options = {
		method: 'PATCH' as const,
		url,
		headers: {
			Accept: 'application/json, text/plain, */*',
			'Content-Type': 'application/x-www-form-urlencoded',
		},
		body: payload,
		json: true,
		resolveWithFullResponse: true,
	};

	ctx.logger.debug(`Sending message to agent ${agentId}, conversation ${conversationId}`);
	const fullResponse = (await ctx.helpers.requestOAuth2.call(
		ctx,
		'pegalaunchpadOAuth2Api',
		options,
	)) as IDataObject;

	const msgBody = extractResponseBody(fullResponse);
	const msgHeaders = extractSafeHeaders(
		(fullResponse.headers ?? {}) as Record<string, unknown>,
	);

	ctx.logger.debug(
		`Successfully sent message to agent ${agentId}, conversation ${conversationId}`,
	);
	return { body: msgBody, headers: msgHeaders };
}

/** Dispatch to the correct resource handler based on the resource parameter. */
const resourceHandlers: Record<
	string,
	(ctx: IExecuteFunctions, operation: string, i: number) => Promise<IPegaApiResponse>
> = {
	case: handleCase,
	attachment: handleAttachment,
	pulse: handlePulse,
	assignment: handleAssignment,
	user: handleUser,
	agent: handleAgent,
};

export class PegaLaunchpad implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Launchpad by Pegasystems',
		name: 'pegaLaunchpad',
		icon: 'file:pegalaunchpad.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Consume Pega Launchpad API',
		defaults: {
			name: 'Pega Launchpad',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'pegalaunchpadOAuth2Api',
				required: true,
				displayOptions: {
					show: {
						authentication: ['oAuth2'],
					},
				},
			},
		],
		properties: [
			{
				displayName: 'Authentication',
				name: 'authentication',
				type: 'options',
				options: [
					{
						name: 'OAuth2',
						value: 'oAuth2',
					},
				],
				default: 'oAuth2',
				description: 'Authentication method to use',
			},
			{
				displayName: 'Base URL',
				name: 'baseUrl',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'https://your-pega-domain.com',
				description: 'The base URL of your Pega Launchpad instance (without trailing slash)',
			},
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Agent',
						value: 'agent',
						description: 'Interact with Pega AI agents',
					},
					{
						name: 'Assignment',
						value: 'assignment',
						description: 'Represents an assignment in Pega Launchpad',
					},
					{
						name: 'Attachment',
						value: 'attachment',
						description: 'Represents an attachment in Pega Launchpad',
					},
					{
						name: 'Case',
						value: 'case',
						description: 'Represents a case in Pega Launchpad',
					},
					{
						name: 'Pulse',
						value: 'pulse',
						description: 'Represents a pulse in Pega Launchpad',
					},
					{
						name: 'User',
						value: 'user',
						description: 'Represents user actions in Pega Launchpad',
					},
				],
				default: 'case',
			},
			...agentOperations,
			...agentFields,
			...assignmentOperations,
			...assignmentFields,
			...caseOperations,
			...caseFields,
			...attachmentOperations,
			...attachmentFields,
			...pulseOperations,
			...pulseFields,
			...userOperations,
			...userFields,
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		const resource = this.getNodeParameter('resource', 0) as string;
		const operation = this.getNodeParameter('operation', 0) as string;

		this.logger.debug(
			`Running "Pega Launchpad" node resource "${resource}" operation "${operation}"`,
		);

		const handler = resourceHandlers[resource];
		if (!handler) {
			throw new NodeOperationError(this.getNode(), `Unsupported resource: ${resource}`);
		}

		for (let i = 0; i < items.length; i++) {
			try {
				const responseData = await handler(this, operation, i);

				const executionData = this.helpers.constructExecutionMetaData(
					this.helpers.returnJsonArray({
						...responseData.body,
						responseHeaders: responseData.headers,
					}),
					{ itemData: { item: i } },
				);
				returnData.push(...executionData);
			} catch (error) {
				if (this.continueOnFail()) {
					const executionData = this.helpers.constructExecutionMetaData(
						this.helpers.returnJsonArray({ error: (error as Error).message }),
						{ itemData: { item: i } },
					);
					returnData.push(...executionData);
					continue;
				}
				throw error;
			}
		}

		return [returnData];
	}
}

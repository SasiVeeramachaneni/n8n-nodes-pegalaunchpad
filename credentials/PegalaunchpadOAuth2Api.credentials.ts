import type { ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

export class PegalaunchpadOAuth2Api implements ICredentialType {
	name = 'pegalaunchpadOAuth2Api';

	extends = ['oAuth2Api'];

	displayName = 'Pega Launchpad OAuth2 API';

	icon = 'file:pegalaunchpad.svg' as const;

	documentationUrl =
		'https://docs.pega.com/bundle/launchpad/page/platform/launchpad/configure-oauth2-authentication-profile.html';

	// Validate the credential by making a lightweight request to the
	// Pega DX API.  The assignments endpoint returns quickly and
	// confirms that the OAuth2 token is valid.
	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl}}',
			url: '/dx/api/application/v2/assignments',
			method: 'GET',
		},
	};

	properties: INodeProperties[] = [
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: '',
			placeholder: 'https://your-pega-domain.com',
			required: true,
			description:
				'The base URL of your Pega Launchpad instance (without trailing slash). Used for credential validation.',
		},
		{
			displayName: 'Grant Type',
			name: 'grantType',
			type: 'hidden',
			default: 'clientCredentials',
		},
		{
			displayName: 'Access Token URL',
			name: 'accessTokenUrl',
			type: 'string',
			default: '',
			placeholder: 'https://<your-pega-domain>/prweb/PRRestService/oauth2/v1/token',
			required: true,
		},
		{
			displayName: 'Client ID',
			name: 'clientId',
			type: 'string',
			default: '',
			required: true,
		},
		{
			displayName: 'Client Secret',
			name: 'clientSecret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
		},
		{
			displayName: 'Scope',
			name: 'scope',
			type: 'string',
			default: '',
			description: 'Optional: Specify the OAuth2 scope for your Pega API access',
		},
		{
			displayName: 'Authentication',
			name: 'authentication',
			type: 'hidden',
			default: 'body',
		},
	];
}

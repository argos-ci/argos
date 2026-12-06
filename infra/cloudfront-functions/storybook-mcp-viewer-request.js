// Routes the Storybook MCP of a deployment host, and its OAuth discovery
// documents, to the API, which serves them under the host:
// `https://<host>/mcp` becomes `/storybook-mcp/<host>/mcp`.
function handler(event) {
  var request = event.request;
  request.uri = "/storybook-mcp/" + request.headers.host.value + request.uri;
  return request;
}

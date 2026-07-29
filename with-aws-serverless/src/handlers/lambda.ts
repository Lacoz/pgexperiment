import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { handleRequest } from "../lib/router.js";

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  const method = event.requestContext.http.method;
  const path = event.rawPath || "/";
  const body = event.body
    ? event.isBase64Encoded
      ? Buffer.from(event.body, "base64").toString("utf8")
      : event.body
    : undefined;
  const result = await handleRequest(method, path, body, event.pathParameters ?? undefined);
  return {
    statusCode: result.statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(result.body),
  };
};

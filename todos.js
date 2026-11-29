const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const {
  EventBridgeClient,
  PutEventsCommand,
} = require("@aws-sdk/client-eventbridge");
const {
  DynamoDBDocumentClient,
  PutCommand,
  GetCommand,
  QueryCommand,
  UpdateCommand,
  DeleteCommand,
} = require("@aws-sdk/lib-dynamodb");
const { randomUUID } = require("crypto");

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const eventBridge = new EventBridgeClient({});
const TABLE = process.env.TODOS_TABLE;
const EVENT_BUS = process.env.TODO_EVENT_BUS || "default";

const response = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const parseBody = (event) => {
  try {
    return JSON.parse(event.body || "{}");
  } catch {
    return null;
  }
};

const isValidTitle = (title) =>
  typeof title === "string" && title.trim().length > 0;

const getUserId = (event) => event.requestContext?.authorizer?.claims?.sub;

const publishTodoEvent = async (detailType, todoId) => {
  const result = await eventBridge.send(
    new PutEventsCommand({
      Entries: [
        {
          EventBusName: EVENT_BUS,
          Source: "todo.app",
          DetailType: detailType,
          Detail: JSON.stringify({
            todoId,
            occurredAt: new Date().toISOString(),
          }),
        },
      ],
    }),
  );

  if (result.FailedEntryCount > 0) {
    const failedEntry = result.Entries?.find((entry) => entry.ErrorCode);
    throw new Error(
      `EventBridge failed to publish ${detailType}: ${
        failedEntry?.ErrorCode || "unknown error"
      }`,
    );
  }
};

const publishTodoEventBestEffort = async (detailType, todoId) => {
  try {
    await publishTodoEvent(detailType, todoId);
  } catch (err) {
    console.error("Failed to publish todo event", {
      eventType: detailType,
      error: err.message,
    });
  }
};

const parsePageLimit = (value) => {
  if (value === undefined || value === null) return 20;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;

  const limit = Number(value);
  return Number.isSafeInteger(limit) && limit <= 100 ? limit : null;
};

const parseNextToken = (token, userId) => {
  if (typeof token !== "string" || token.length > 1024) return null;

  try {
    const key = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
    if (
      !key ||
      typeof key !== "object" ||
      Array.isArray(key) ||
      key.userId !== userId ||
      typeof key.id !== "string" ||
      key.id.length === 0
    ) {
      return null;
    }
    return { userId: key.userId, id: key.id };
  } catch {
    return null;
  }
};

module.exports.create = async (event) => {
  const userId = getUserId(event);
  if (!userId) return response(401, { error: "unauthorized" });

  const data = parseBody(event);
  if (data === null) {
    return response(400, { error: "invalid JSON" });
  }
  if (!isValidTitle(data.title)) {
    return response(400, { error: "title is required" });
  }

  const item = {
    userId,
    id: randomUUID(),
    title: data.title.trim(),
    done: false,
    createdAt: new Date().toISOString(),
  };

  await client.send(new PutCommand({ TableName: TABLE, Item: item }));
  await publishTodoEventBestEffort("TodoCreated", item.id);
  return response(201, item);
};

module.exports.list = async (event) => {
  const userId = getUserId(event);
  if (!userId) return response(401, { error: "unauthorized" });

  const query = event.queryStringParameters || {};
  const limit = parsePageLimit(query.limit);
  if (!limit) {
    return response(400, { error: "limit must be an integer from 1 to 100" });
  }

  let startKey;
  if (query.nextToken) {
    startKey = parseNextToken(query.nextToken, userId);
    if (!startKey) {
      return response(400, { error: "invalid nextToken" });
    }
  }

  const result = await client.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "userId = :userId",
      ExpressionAttributeValues: { ":userId": userId },
      Limit: limit,
      ExclusiveStartKey: startKey,
    }),
  );

  const nextToken = result.LastEvaluatedKey
    ? Buffer.from(JSON.stringify(result.LastEvaluatedKey)).toString("base64url")
    : null;

  return response(200, { items: result.Items || [], nextToken });
};

module.exports.get = async (event) => {
  const userId = getUserId(event);
  if (!userId) return response(401, { error: "unauthorized" });

  const { id } = event.pathParameters;
  const result = await client.send(
    new GetCommand({ TableName: TABLE, Key: { userId, id } }),
  );
  if (!result.Item) return response(404, { error: "not found" });
  return response(200, result.Item);
};

module.exports.update = async (event) => {
  const userId = getUserId(event);
  if (!userId) return response(401, { error: "unauthorized" });

  const { id } = event.pathParameters;
  const data = parseBody(event);
  if (data === null) {
    return response(400, { error: "invalid JSON" });
  }
  if (!isValidTitle(data.title)) {
    return response(400, { error: "title is required" });
  }
  if (typeof data.done !== "boolean") {
    return response(400, { error: "done must be true or false" });
  }

  try {
    const result = await client.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { userId, id },
        UpdateExpression: "SET title = :title, done = :done",
        ExpressionAttributeValues: {
          ":title": data.title.trim(),
          ":done": data.done,
        },
        ConditionExpression: "attribute_exists(userId)",
        ReturnValues: "ALL_NEW",
      }),
    );
    await publishTodoEventBestEffort("TodoUpdated", id);
    return response(200, result.Attributes);
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") {
      return response(404, { error: "not found" });
    }
    throw err;
  }
};

module.exports.remove = async (event) => {
  const userId = getUserId(event);
  if (!userId) return response(401, { error: "unauthorized" });

  const { id } = event.pathParameters;
  try {
    await client.send(
      new DeleteCommand({
        TableName: TABLE,
        Key: { userId, id },
        ConditionExpression: "attribute_exists(userId)",
      }),
    );
    await publishTodoEventBestEffort("TodoDeleted", id);
    return response(204, {});
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") {
      return response(404, { error: "not found" });
    }
    throw err;
  }
};

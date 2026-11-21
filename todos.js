const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const {
  DynamoDBDocumentClient,
  PutCommand,
  GetCommand,
  ScanCommand,
  UpdateCommand,
  DeleteCommand,
} = require("@aws-sdk/lib-dynamodb");
const { randomUUID } = require("crypto");

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE = process.env.TODOS_TABLE;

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

module.exports.create = async (event) => {
  const data = parseBody(event);
  if (data === null) {
    return response(400, { error: "invalid JSON" });
  }
  if (!isValidTitle(data.title)) {
    return response(400, { error: "title is required" });
  }

  const item = {
    id: randomUUID(),
    title: data.title.trim(),
    done: false,
    createdAt: new Date().toISOString(),
  };

  await client.send(new PutCommand({ TableName: TABLE, Item: item }));
  return response(201, item);
};

module.exports.list = async () => {
  const result = await client.send(new ScanCommand({ TableName: TABLE }));
  return response(200, result.Items);
};

module.exports.get = async (event) => {
  const { id } = event.pathParameters;
  const result = await client.send(
    new GetCommand({ TableName: TABLE, Key: { id } }),
  );
  if (!result.Item) return response(404, { error: "not found" });
  return response(200, result.Item);
};

module.exports.update = async (event) => {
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
        Key: { id },
        UpdateExpression: "SET title = :title, done = :done",
        ExpressionAttributeValues: {
          ":title": data.title.trim(),
          ":done": data.done,
        },
        ConditionExpression: "attribute_exists(id)",
        ReturnValues: "ALL_NEW",
      }),
    );
    return response(200, result.Attributes);
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") {
      return response(404, { error: "not found" });
    }
    throw err;
  }
};

module.exports.remove = async (event) => {
  const { id } = event.pathParameters;
  try {
    await client.send(
      new DeleteCommand({
        TableName: TABLE,
        Key: { id },
        ConditionExpression: "attribute_exists(id)",
      }),
    );
    return response(204, {});
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") {
      return response(404, { error: "not found" });
    }
    throw err;
  }
};

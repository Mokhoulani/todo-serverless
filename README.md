# Todo API (Serverless)

A serverless REST API for managing todos, built with the Serverless Framework on AWS.

## Architecture

```
Client (browser, curl, REST Client)
        │
        ▼
Amazon API Gateway (HTTP routes)
        │
        ▼
AWS Lambda (Node.js 22.x, one function per route)
        │
        ▼
Amazon DynamoDB (table: todo-app-dev-todos)
```

- **API Gateway** receives HTTP requests and routes them to the matching Lambda function.
- **Lambda** runs the handler code. There is no server to manage, and you pay only for requests.
- **DynamoDB** stores the todos. It uses on-demand billing (`PAY_PER_REQUEST`), so there is no cost when the API is idle.
- **IAM** gives the Lambda functions permission to read and write only this table.

## Project structure

```
todo-serverless/
├── serverless.yml   # Infrastructure: functions, routes, table, IAM role
├── hello.js         # Hello endpoint (GET /hello)
├── todos.js         # CRUD handlers for todos
├── todo-api.http    # Test requests for every route
└── package.json     # Dependencies
```

## Endpoints

Base URL after deployment: `https://<api-id>.execute-api.eu-north-1.amazonaws.com/dev`

| Method | Path          | Description        | Success | Errors                               |
|--------|---------------|--------------------|---------|--------------------------------------|
| GET    | `/hello`      | Health check       | 200     |                                      |
| POST   | `/todos`      | Create a todo      | 201     | 400 if `title` is missing or empty   |
| GET    | `/todos`      | List all todos     | 200     |                                      |
| GET    | `/todos/{id}` | Get one todo       | 200     | 404 if the todo does not exist       |
| PUT    | `/todos/{id}` | Update a todo      | 200     | 400 if the JSON is invalid; 404 if not found |
| DELETE | `/todos/{id}` | Delete a todo      | 204     | See limitations below                |

### Request and response examples

Create a todo:

```http
POST /todos
Content-Type: application/json

{ "title": "Buy milk" }
```

Response (201):

```json
{
  "id": "03be6c2c-0347-4d7d-bbaf-4e743361d29f",
  "title": "Buy milk",
  "done": false,
  "createdAt": "2026-11-21T20:05:54.058Z"
}
```

Update a todo:

```http
PUT /todos/{id}
Content-Type: application/json

{ "title": "Buy milk", "done": true }
```

Errors use the same shape everywhere:

```json
{ "error": "title is required" }
```

## Deploy and remove

Requirements: Node.js, the Serverless Framework CLI, and AWS credentials configured with `aws configure`.

```bash
npm install
serverless deploy     # creates or updates the stack and prints the endpoints
serverless info       # lists the deployed routes
serverless remove     # deletes all resources created by the deploy
```

After `serverless remove` and a new deploy, the API ID changes, so update the base URL in your requests.

## Testing

Open `todo-api.http` in VS Code with the REST Client extension and click **Send Request** on each block, from top to bottom. Request 2 saves the new todo's id, and requests 4 to 7 use it.

Expected results:

1. `GET /hello` returns 200
2. `POST /todos` returns 201
3. `GET /todos` returns 200 with the list
4. `GET /todos/{id}` returns 200
5. `PUT /todos/{id}` returns 200 with `done: true`
6. `DELETE /todos/{id}` returns 204
7. `GET /todos/{id}` after delete returns 404
8. `POST /todos` with an empty title returns 400

## Logs and monitoring

Each Lambda function writes its logs to CloudWatch, in a log group named `/aws/lambda/todo-app-dev-<functionName>`, for example `/aws/lambda/todo-app-dev-createTodo`. Each request produces a START, END, and REPORT entry. The REPORT line shows duration and memory use.

## Known limitations

- **DELETE on a missing id returns 204, not 404.** The handler ignores the failed condition check, so the response is the same whether the todo existed or not.
- **`GET /todos` uses `Scan`,** which reads the whole table. This is fine for a small project, but for a large table it should be replaced with `Query` and pagination.
- **No authentication.** Anyone with the URL can read and change todos.
- **PUT does not validate all fields.** A missing `title` in the update body is stored as empty, and `done` is coerced to a boolean.
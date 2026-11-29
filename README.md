# Todo API (Serverless)

A serverless REST API for managing personal todos, built with Serverless Framework v4 on AWS.

## Architecture

```
Client
  │
  ▼
Amazon API Gateway ── Cognito user-pool authorizer (todo routes)
  │
  ▼
AWS Lambda (one function per API route)
  │
  ├── Amazon DynamoDB (todos partitioned by user)
  └── Amazon EventBridge (todo lifecycle events)
          │
          ▼
       Logging Lambda ── CloudWatch Logs
```

- **API Gateway** exposes the REST API. `/hello` is public; every todo route requires a Cognito ID token.
- **Amazon Cognito** authenticates users. The verified token's `sub` claim is used as the todo owner's ID; clients cannot choose another owner.
- **Lambda** runs business logic without a server to manage.
- **DynamoDB** uses the composite key `(userId, id)` and on-demand billing (`PAY_PER_REQUEST`). Queries are scoped to one user and paginated.
- **EventBridge** receives `TodoCreated`, `TodoUpdated`, and `TodoDeleted` events. A separate Lambda consumes these events and writes a limited event summary to CloudWatch.
- **IAM** gives the hello and event-logging functions only basic logging permissions. Todo handlers can access only this table and publish to the default event bus.

## Routes

Base URL after deployment: `https://<api-id>.execute-api.eu-north-1.amazonaws.com/dev`

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/hello` | Public | Health check |
| POST | `/todos` | Cognito | Create a todo |
| GET | `/todos` | Cognito | List the signed-in user's todos |
| GET | `/todos/{id}` | Cognito | Get one of the user's todos |
| PUT | `/todos/{id}` | Cognito | Update one of the user's todos |
| DELETE | `/todos/{id}` | Cognito | Delete one of the user's todos |

Todo operations return `401` when invoked without an authenticated identity, `404` when an item is not available to the signed-in user, and `400` for invalid input.

### Pagination

`GET /todos` accepts `limit` from 1 to 100 (default 20). Its response is:

```json
{
  "items": [
    {
      "userId": "cognito-user-sub",
      "id": "03be6c2c-0347-4d7d-bbaf-4e743361d29f",
      "title": "Buy milk",
      "done": false,
      "createdAt": "2026-11-21T20:05:54.058Z"
    }
  ],
  "nextToken": "eyJ1c2VySWQiOi..."
}
```

Pass `nextToken` back to `GET /todos` to retrieve the next page. Tokens are scoped to the signed-in user.

## Deploy

Requirements: Node.js 22, Serverless Framework v4, AWS CLI credentials with permission to deploy Lambda, API Gateway, Cognito, DynamoDB, EventBridge, IAM, and CloudWatch resources.

The table's key changed from `id` to `(userId, id)`. If the old development stack still exists, **removing it deletes its DynamoDB data and Cognito users**. Only do this for a disposable dev stack:

```powershell
serverless remove
serverless deploy
serverless info
```

Read `UserPoolId` and `UserPoolClientId` from the stack outputs. Removing and redeploying also changes the API ID, so update `@baseUrl` in `todo-api.http`.

## Create a test user and get a token

Replace the placeholders with the output values. Use a password satisfying the configured policy (at least eight characters with uppercase, lowercase, and a number):

```powershell
aws cognito-idp admin-create-user --user-pool-id <POOL_ID> --username test@example.com --message-action SUPPRESS --region eu-north-1
aws cognito-idp admin-set-user-password --user-pool-id <POOL_ID> --username test@example.com --password "YourPassword123" --permanent --region eu-north-1
aws cognito-idp initiate-auth --auth-flow USER_PASSWORD_AUTH --client-id <CLIENT_ID> --auth-parameters "USERNAME=test@example.com,PASSWORD=YourPassword123" --region eu-north-1 --query "AuthenticationResult.IdToken" --output text
```

Copy the ID token into `@token` in `todo-api.http`. Send it as the `Authorization` header **without** a `Bearer` prefix; API Gateway's Cognito authorizer validates the token. ID tokens expire, so obtain a fresh one when requests start returning `401`.

## Test

Open `todo-api.http` in VS Code with the REST Client extension and run requests in order. The file checks the public route, the unauthenticated `401`, authenticated CRUD, pagination, and invalid input. Confirm that the second page contains the other todo.

To demonstrate the event flow, create, update, and delete todos, then inspect the `/aws/lambda/todo-app-dev-logTodoEvent` CloudWatch log group. The event logger records only the event type and todo ID, not the todo title or user ID.

## Security and scalability notes

- The Cognito authorizer rejects unauthenticated requests before they reach todo Lambdas.
- Each handler derives `userId` from the verified Cognito `sub` claim, and the DynamoDB partition key enforces per-user data isolation.
- Todo IAM permissions are limited to the application's table and the default EventBridge bus; the public hello and event logger roles have no data access.
- DynamoDB `Query` avoids a full-table `Scan`; pagination caps each request at 100 items.
- DynamoDB on-demand billing and stateless Lambdas support variable traffic without pre-provisioned capacity.
- EventBridge publishing is best-effort. If publishing fails after a todo write succeeds, the API still returns the success response and logs the failure. The database is the source of truth, and events are a side effect. A production system would use a transactional outbox or retry queue to guarantee delivery.

## Screencast outline

1. Explain the plan and the tradeoffs between serverless and containers.
2. Show API Gateway routes, Lambda handlers, DynamoDB's user-scoped key, Cognito authorization, and least-privilege roles.
3. Demonstrate a `401` without a token, then sign in and show CRUD, pagination, and a user's isolated data.
4. Create or update a todo and show the EventBridge-triggered CloudWatch log.
5. Explain scaling choices and limitations.
    


    ## Create a test user and get a token

The API uses Amazon Cognito for sign-in. Each todo request must include an ID token from the user pool. Commands are shown for Windows (PowerShell) and macOS/Linux (bash or zsh).

### 1. Get the Cognito IDs

After deploying, read the user pool ID and app client ID from the stack outputs. Use the same command on both systems:

```bash
aws cloudformation describe-stacks --stack-name todo-app-dev --region eu-north-1 --query "Stacks[0].Outputs" --output table
```

Use `UserPoolId` as `<POOL_ID>` and `UserPoolClientId` as `<CLIENT_ID>` in the commands below.

### 2. Create a user

Sign up with an email address and a password that meets the policy (at least 8 characters, with an uppercase letter, a lowercase letter, and a number). Cognito creates the user with status `UNCONFIRMED` and sends a verification code to the email address.

**Windows (PowerShell)**

```powershell
aws cognito-idp sign-up --client-id <CLIENT_ID> --username <EMAIL> --password "<PASSWORD>" --user-attributes Name=email,Value=<EMAIL> --region eu-north-1
```

**macOS / Linux (bash or zsh)**

```bash
aws cognito-idp sign-up --client-id <CLIENT_ID> --username <EMAIL> --password "<PASSWORD>" --user-attributes Name=email,Value=<EMAIL> --region eu-north-1
```

### 3. Confirm the user

For testing, confirm the user directly without the email code. The command is the same on both systems:

```bash
aws cognito-idp admin-confirm-sign-up --user-pool-id <POOL_ID> --username <EMAIL> --region eu-north-1
```

To test the real email flow instead, use the 6-digit code from the email:

```bash
aws cognito-idp confirm-sign-up --client-id <CLIENT_ID> --username <EMAIL> --confirmation-code <CODE> --region eu-north-1
```

### 4. Get an ID token

**Windows (PowerShell)**

```powershell
$token = aws cognito-idp initiate-auth --auth-flow USER_PASSWORD_AUTH --client-id <CLIENT_ID> --auth-parameters "USERNAME=<EMAIL>,PASSWORD=<PASSWORD>" --region eu-north-1 --query "AuthenticationResult.IdToken" --output text
```

**macOS / Linux (bash or zsh)**

```bash
TOKEN=$(aws cognito-idp initiate-auth --auth-flow USER_PASSWORD_AUTH --client-id <CLIENT_ID> --auth-parameters "USERNAME=<EMAIL>,PASSWORD=<PASSWORD>" --region eu-north-1 --query "AuthenticationResult.IdToken" --output text)
```

Copy the printed token into `@token` in `todo-api.http`. Keep it in a variable for the rest of the session: `$token` on Windows, `$TOKEN` on macOS/Linux.

### 5. Call the API

**Windows (PowerShell)**

```powershell
$base = "https://<API_ID>.execute-api.eu-north-1.amazonaws.com/dev"
Invoke-RestMethod -Uri "$base/todos" -Headers @{ Authorization = $token }
```

**macOS / Linux (bash or zsh)**

```bash
BASE="https://<API_ID>.execute-api.eu-north-1.amazonaws.com/dev"
curl -H "Authorization: $TOKEN" "$BASE/todos"
```

Send the token **without** the word `Bearer`. A request without a token returns `401`.

### Token expiry

ID tokens expire after one hour. If requests return `401`, run step 4 again to get a new token, then update `@token`.

### Security note

The `@token` value in `todo-api.http` is a live credential. Replace it with a placeholder such as `@token = PASTE_TOKEN_HERE` before committing. Never commit passwords.
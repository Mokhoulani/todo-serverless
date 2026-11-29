module.exports.logTodoEvent = async (event) => {
  const detail = event.detail || {};
  console.info(
    JSON.stringify({
      message: "Todo event received",
      eventType: event["detail-type"],
      todoId: detail.todoId,
      occurredAt: detail.occurredAt,
    }),
  );
};

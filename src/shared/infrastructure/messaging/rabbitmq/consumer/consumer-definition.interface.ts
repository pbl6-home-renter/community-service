/** Configuration needed to create one RabbitMQ consumer queue. */
export interface ConsumerDefinition {
  /** Handler name, used as `@RabbitSubscribe({ name })`. */
  name: string;
  /** Durable queue; also prefixes the `.retry` and `.dlq` queues. */
  queue: string;
  /** Routing keys bound on the events exchange. */
  routingKeys: readonly string[];
  /**
   * Defaults to true: messages are handled one at a time, in queue order.
   * Set false for order-independent consumers (e.g. notifications) so the
   * queue uses the default channel and handles `RABBITMQ_PREFETCH` messages
   * concurrently. The handler must then be safe to run in parallel.
   */
  ordered?: boolean;
}

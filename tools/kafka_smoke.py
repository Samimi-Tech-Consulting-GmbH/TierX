"""One synthetic round trip on the disposable CI Compose network."""
import asyncio

from aiokafka import AIOKafkaConsumer, AIOKafkaProducer


async def smoke():
    servers = "kafka:9092"
    topic = "tierx-security-smoke"
    async with AIOKafkaProducer(bootstrap_servers=servers) as producer:
        await producer.send_and_wait(topic, b"synthetic")
    async with AIOKafkaConsumer(topic, bootstrap_servers=servers, auto_offset_reset="earliest",
                               enable_auto_commit=False) as consumer:
        message = await asyncio.wait_for(consumer.getone(), timeout=30)
        if message.value != b"synthetic":
            raise RuntimeError("Unexpected Kafka message")


if __name__ == "__main__":
    asyncio.run(smoke())

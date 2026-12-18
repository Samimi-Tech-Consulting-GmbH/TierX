"""Exercise consumer-group offsets on the disposable CI Compose network."""
import asyncio

from aiokafka import AIOKafkaConsumer, AIOKafkaProducer


async def smoke():
    servers = "kafka:9092"
    topic = "received"
    async with AIOKafkaProducer(bootstrap_servers=servers) as producer:
        for value in (b"first", b"second"):
            await producer.send_and_wait(topic, value, partition=0)

    # Both messages already exist: a new consumer must honor the first commit,
    # not start at the beginning or silently skip to the end.
    for expected in (b"first", b"second"):
        async with AIOKafkaConsumer(
            topic, bootstrap_servers=servers, group_id="tierx-smoke",
            auto_offset_reset="earliest", enable_auto_commit=False,
        ) as consumer:
            message = await asyncio.wait_for(consumer.getone(), timeout=30)
            if message.value != expected:
                raise RuntimeError("Unexpected Kafka group offset")
            await consumer.commit()


if __name__ == "__main__":
    asyncio.run(asyncio.wait_for(smoke(), timeout=90))

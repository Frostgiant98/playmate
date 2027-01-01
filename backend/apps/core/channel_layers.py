from channels_redis.core import RedisChannelLayer


class PlaymateRedisChannelLayer(RedisChannelLayer):
    """Redis channel layer with a longer idle receive window for WebSockets."""

    brpop_timeout = 15

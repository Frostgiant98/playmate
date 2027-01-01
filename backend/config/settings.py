"""
Django settings for Playmate backend.
"""

import os
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from dotenv import load_dotenv

# Build paths inside the project like this: BASE_DIR / 'subdir'.
BASE_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BASE_DIR.parent

# Load environment variables from root .env (or backend/.env if present).
load_dotenv(ROOT_DIR / '.env')
load_dotenv(BASE_DIR / '.env')


def _get_bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {'1', 'true', 'yes', 'on'}


def _get_list(name: str, default: list[str] | None = None) -> list[str]:
    value = os.getenv(name)
    if not value:
        return default or []
    return [item.strip() for item in value.split(',') if item.strip()]


IS_VERCEL = os.getenv('VERCEL') == '1'
DEBUG = _get_bool('DJANGO_DEBUG', default=not IS_VERCEL)

SECRET_KEY = os.getenv('DJANGO_SECRET_KEY')
if not SECRET_KEY:
    if DEBUG:
        SECRET_KEY = 'dev-only-insecure-secret-key-change-in-production'
    else:
        raise RuntimeError('DJANGO_SECRET_KEY must be set when DJANGO_DEBUG is False.')

_vercel_hosts = [
    host.strip()
    for var in ('VERCEL_URL', 'VERCEL_BRANCH_URL', 'VERCEL_PROJECT_PRODUCTION_URL')
    if (host := os.getenv(var))
]

ALLOWED_HOSTS = list(
    dict.fromkeys(
        _get_list('DJANGO_ALLOWED_HOSTS', ['localhost', '127.0.0.1']) + _vercel_hosts
    )
)
CSRF_TRUSTED_ORIGINS = list(
    dict.fromkeys(
        _get_list(
            'DJANGO_CSRF_TRUSTED_ORIGINS',
            ['http://localhost:5173', 'http://127.0.0.1:5173'],
        )
        + [f'https://{host}' for host in _vercel_hosts]
    )
)


# Application definition

INSTALLED_APPS = [
    'daphne',
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'channels',
    'apps.core',
    'apps.players',
    'apps.rooms',
    'apps.games',
]

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'config.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'config.wsgi.application'
ASGI_APPLICATION = 'config.asgi.application'


# Database (PostgreSQL)
# https://docs.djangoproject.com/en/5.2/ref/settings/#databases

def _database_config_from_env() -> dict:
    database_url = os.getenv('DATABASE_URL')
    if database_url:
        parsed = urlparse(database_url)
        if parsed.scheme == 'sqlite':
            if parsed.path == '/:memory:' or parsed.netloc == ':memory:':
                name = ':memory:'
            else:
                name = unquote(parsed.path)
                if (
                    os.name == 'nt'
                    and len(name) >= 3
                    and name[0] == '/'
                    and name[2] == ':'
                ):
                    name = name[1:]
                if parsed.netloc:
                    name = str(ROOT_DIR / parsed.netloc / name.lstrip('/'))
            return {
                'ENGINE': 'django.db.backends.sqlite3',
                'NAME': name,
            }
        if parsed.scheme not in {'postgres', 'postgresql'}:
            raise ValueError(f'Unsupported DATABASE_URL scheme: {parsed.scheme}')

        config: dict = {
            'ENGINE': 'django.db.backends.postgresql',
            'NAME': unquote(parsed.path.lstrip('/')),
            'USER': unquote(parsed.username or ''),
            'PASSWORD': unquote(parsed.password or ''),
            'HOST': parsed.hostname or 'localhost',
            'PORT': str(parsed.port or 5432),
        }
        options = {k: v[-1] for k, v in parse_qs(parsed.query).items() if v}
        if options:
            config['OPTIONS'] = options
        return config

    return {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME': os.getenv('POSTGRES_DB', 'playmate'),
        'USER': os.getenv('POSTGRES_USER', 'playmate'),
        'PASSWORD': os.getenv('POSTGRES_PASSWORD', 'playmate'),
        'HOST': os.getenv('POSTGRES_HOST', 'localhost'),
        'PORT': os.getenv('POSTGRES_PORT', '5432'),
    }


DATABASES = {
    'default': _database_config_from_env(),
}


# Redis & Django Channels
REDIS_URL = os.getenv('REDIS_URL', 'redis://localhost:6379/0')

CHANNEL_LAYERS = {
    'default': (
        {
            'BACKEND': 'channels.layers.InMemoryChannelLayer',
        }
        if (
            os.getenv('CHANNEL_LAYER_BACKEND', '').strip().lower() == 'memory'
            or (
                DEBUG
                and not IS_VERCEL
                and os.getenv('CHANNEL_LAYER_BACKEND', '').strip().lower() != 'redis'
            )
        )
        else {
            'BACKEND': 'apps.core.channel_layers.PlaymateRedisChannelLayer',
            'CONFIG': {
                'hosts': [
                    {
                        'address': REDIS_URL,
                        'socket_connect_timeout': 5,
                        'socket_timeout': 20,
                    }
                ],
            },
        }
    ),
}


# Password validation
# https://docs.djangoproject.com/en/5.2/ref/settings/#auth-password-validators

AUTH_PASSWORD_VALIDATORS = [
    {
        'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator',
    },
]


# Internationalization
# https://docs.djangoproject.com/en/5.2/topics/i18n/

LANGUAGE_CODE = 'en-us'

TIME_ZONE = 'UTC'

USE_I18N = True

USE_TZ = True


# Static files (CSS, JavaScript, Images)
# https://docs.djangoproject.com/en/5.2/howto/static-files/

STATIC_URL = 'static/'

# Default primary key field type
# https://docs.djangoproject.com/en/5.2/ref/settings/#default-auto-field

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

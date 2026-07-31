"""Application factory and top-level dependency container."""

from dataclasses import dataclass
from typing import Optional

from flask import Flask

from .chat_routes import ChatRouteDeps, create_chat_blueprint
from .http_routes import ServiceRouteDeps, create_service_blueprint


@dataclass(frozen=True)
class ServiceContainer:
    chat_routes: ChatRouteDeps
    service_routes: ServiceRouteDeps


def create_application(
    container: ServiceContainer,
    config_overrides: Optional[dict] = None,
):
    """Build an isolated Flask application from explicit dependencies."""

    if container is None:
        raise ValueError('ServiceContainer is required')

    app = Flask(__name__)
    if config_overrides:
        app.config.update(config_overrides)
    app.extensions['service_container'] = container
    app.register_blueprint(create_chat_blueprint(container.chat_routes))
    app.register_blueprint(create_service_blueprint(container.service_routes))
    return app

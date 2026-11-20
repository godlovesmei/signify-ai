import pytest
from pydantic import ValidationError
from app.config.word_settings import WordSettings


def test_production_does_not_accept_local_store_or_missing_keys():
    with pytest.raises(ValidationError):
        WordSettings(_env_file=None, environment="production")
    with pytest.raises(ValidationError, match="Production requires"):
        WordSettings(_env_file=None, environment="production", supabase_url="https://example.supabase.co",
                     allowed_origins=["https://signify.example"], event_store="sqlite")


def test_production_ignores_local_dotenv_and_requires_https(monkeypatch, tmp_path):
    dotenv = tmp_path / "local.env"
    dotenv.write_text("WORD_SERVICE_ROLE_KEY=should-never-load\n")
    settings = WordSettings(_env_file=dotenv, environment="production", supabase_url="https://example.supabase.co",
                            allowed_origins=["https://signify.example"], event_store="supabase",
                            anon_key="synthetic-public", service_role_key="synthetic-explicit-server")
    assert settings.service_role_key.get_secret_value() == "synthetic-explicit-server"
    assert settings.issuer == "https://example.supabase.co/auth/v1"
    with pytest.raises(ValidationError):
        WordSettings(_env_file=None, environment="production", supabase_url="https://example.supabase.co",
                     allowed_origins=["http://signify.example"], event_store="supabase",
                     anon_key="synthetic-public", service_role_key="synthetic-server")


@pytest.mark.parametrize("updates", [{"allowed_origins": []}, {"allowed_origins": ["*"]},
                                   {"inference_device": "mps"}])
def test_invalid_origins_and_inference_device_are_rejected(updates):
    with pytest.raises(ValidationError):
        WordSettings(_env_file=None, **updates)

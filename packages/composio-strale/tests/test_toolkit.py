"""The toolkit's default base URL and the key from the environment."""

import os
import unittest


class TestToolkit(unittest.TestCase):
    def test_toolkit_init(self):
        from composio_strale import StraleToolkit
        toolkit = StraleToolkit(api_key="sk_test_123")
        assert toolkit.api_key == "sk_test_123"
        assert toolkit.base_url == "https://api.strale.io"

    def test_toolkit_env_key(self):
        from composio_strale import StraleToolkit
        os.environ["STRALE_API_KEY"] = "sk_env_test"
        toolkit = StraleToolkit()
        assert toolkit.api_key == "sk_env_test"
        del os.environ["STRALE_API_KEY"]


if __name__ == "__main__":
    unittest.main()

import os
import tempfile

tmp = tempfile.TemporaryDirectory()
os.environ["DATABASE_URL"] = "sqlite:///" + tmp.name + "/test.db"
os.environ["ROUTING_MODE"] = "demo"

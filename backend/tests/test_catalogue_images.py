from io import BytesIO
from unittest.mock import Mock

from fastapi.testclient import TestClient

from formaos.api import main as api
from formaos.api.catalogue_images import CatalogueImages


def test_catalogue_image_route_and_generation_use_same_r2_key(tmp_path, monkeypatch):
    for setting in ("ENDPOINT_URL", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY"):
        monkeypatch.delenv(f"CATALOGUE_R2_{setting}", raising=False)
    catalogue = tmp_path / "catalogue.csv"
    catalogue.write_text("image_path,image_available\n/product-images/chair.jpg,true\n", encoding="utf-8")
    images = CatalogueImages(catalogue, tmp_path)
    images.bucket = "myspace-abo-catalogue"
    images.client = Mock()
    images.client.get_object.side_effect = lambda **_: {"Body": BytesIO(b"photo")}
    monkeypatch.setattr(api, "catalogue_images", images)

    client = TestClient(api.app)
    response = client.get("/api/catalogue/images/chair.jpg")
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/jpeg"
    assert response.content == b"photo"
    assert client.get("/api/catalogue/images/unlisted.jpg").status_code == 404
    images.client.get_object.assert_called_once_with(Bucket=images.bucket, Key="product-images/chair.jpg")

    design = {"grounder_output": {"grounded_slots": [{
        "slot": {"category": "chair"},
        "selected_item": {"item_id": "chair-1", "image_path": "/product-images/chair.jpg"},
    }]}}
    assert api.product_image_references(design, 1)[0][1] == "data:image/jpeg;base64,cGhvdG8="
    assert api.product_match_candidates(design)[0]["image_data_url"] == "data:image/jpeg;base64,cGhvdG8="
    assert images.client.get_object.call_count == 3

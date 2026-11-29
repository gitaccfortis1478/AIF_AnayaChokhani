import json

import httpx

from formaos.catalogue import index_catalogue


def test_pgvector_search_passes_all_fit_filters(monkeypatch):
    def match(request):
        assert request.url.path == "/rpc/yourspace_match_catalogue"
        params = json.loads(request.content)
        assert params == {
            "query_embedding": index_catalogue.hashing_embedding("wooden sofa"),
            "category_filter": "sofa",
            "width_limit": 240,
            "depth_limit": 100,
            "height_limit": 95,
            "price_limit": 25000,
            "match_count": 3,
        }
        return httpx.Response(200, json=[{"metadata": {"item_id": "sofa-1"}, "distance": 0.25}])

    monkeypatch.setenv("CATALOGUE_VECTOR_STORE", "pgvector")
    monkeypatch.setattr(index_catalogue, "supabase_catalogue_client",
                        lambda: httpx.Client(base_url="https://test.invalid", transport=httpx.MockTransport(match)))

    results = index_catalogue.search_items("wooden sofa", "sofa", 240, 100, 25000, 3, max_height_cm=95)

    assert results == [{"item_id": "sofa-1", "distance": 0.25}]

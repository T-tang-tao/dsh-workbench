from __future__ import annotations

import pytest

from utils.data_loader import expand_cases


def test_parametrize_expands_dict_rows(tmp_path):
    path = tmp_path / "cases.yaml"
    path.write_text(
        """
cases:
  - case_id: LOGIN
    steps:
      - action: POST /login
        request_data:
          username: "{user}"
    parametrize:
      - user: alice
      - user: bob
""",
        encoding="utf-8",
    )

    cases = expand_cases(path)
    assert [case["case_id"] for case in cases] == ["LOGIN[user=alice]", "LOGIN[user=bob]"]
    assert [case["_params"] for case in cases] == [{"user": "alice"}, {"user": "bob"}]


@pytest.mark.parametrize(
    "parametrize",
    [
        {"user": "alice"},
        ["alice"],
    ],
)
def test_parametrize_rejects_non_dict_rows(tmp_path, parametrize):
    path = tmp_path / "cases.yaml"
    path.write_text(
        f"""
cases:
  - case_id: LOGIN
    steps: []
    parametrize: {parametrize!r}
""",
        encoding="utf-8",
    )

    with pytest.raises(ValueError, match="parametrize"):
        expand_cases(path)

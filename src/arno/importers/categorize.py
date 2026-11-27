"""Categorizing after commit: rules and 60-day refunds, then main-agent batches."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel

from arno.db.conn import Connection
from arno.importers import rules as rules_mod
from arno.importers.rules import normalize_pattern
from arno.ledger.audit import write_group
from arno.ledger.categories import upsert_rule_in_group

BATCH_PAYEES = 50


class Answer(BaseModel):
    key: str
    category: str
    confidence: Literal["high", "low"]


async def _counts(conn: Connection, import_id: str) -> tuple[int, int]:
    row = await conn.fetchrow_required(
        """
        SELECT
            count(*) FILTER (
                WHERE EXISTS (
                    SELECT 1 FROM movement_legs ml
                    WHERE ml.movement_id = m.id AND ml.category_id IS NOT NULL
                )
            )::int AS labeled,
            count(*) FILTER (
                WHERE NOT EXISTS (
                    SELECT 1 FROM movement_legs ml
                    WHERE ml.movement_id = m.id AND ml.category_id IS NOT NULL
                )
            )::int AS uncategorized
        FROM statement_lines sl
        JOIN movements m ON m.id = sl.movement_id
        WHERE sl.import_id = $1 AND sl.match_state = 'merged'
        """,
        import_id,
    )
    return int(row["labeled"]), int(row["uncategorized"])


async def _save(
    conn: Connection, import_id: str, answers: list[Answer], by_name: dict[str, tuple[str, str]]
) -> None:
    """One write group: a high answer labels its rows and becomes an `llm` rule; the rest keep
    the model's guess as a hint. The import lock comes first, as in undo, so a save that waited
    for an undo finds nothing left to label."""
    async with write_group(conn, actor="agent") as group:
        await rules_mod.lock_import(conn, import_id)
        pending = await rules_mod.pending_rows(conn, import_id)
        for answer in answers:
            key = normalize_pattern(answer.key)
            chosen = by_name.get(normalize_pattern(answer.category))
            movement_ids = pending.get(key)
            if not movement_ids:
                continue
            # A payment app fronts any merchant, so its name never becomes a rule.
            if (
                answer.confidence == "high"
                and chosen
                and chosen[1] != "Other"
                and not rules_mod.is_payment_app(key)
            ):
                rule = await upsert_rule_in_group(
                    conn, group, pattern=key, category_id=chosen[0], source="llm"
                )
                for movement_id in movement_ids:
                    await rules_mod.label(
                        conn, group, movement_id, str(rule["category_id"]), str(rule["id"])
                    )
                continue
            hint = {"category_id": chosen[0] if chosen else None, "reason": None}
            for movement_id in movement_ids:
                before = await conn.fetchrow_required(
                    "SELECT * FROM movements WHERE id = $1", movement_id
                )
                after = await conn.fetchrow_required(
                    "UPDATE movements SET category_hint = $1 WHERE id = $2 RETURNING *",
                    hint,
                    movement_id,
                )
                if dict(after) != dict(before):
                    group.record_updated("movements", movement_id, dict(before), dict(after))
        if group.entries:
            await rules_mod.record_categorize_group(
                conn, import_id=import_id, group_id=group.group_id
            )


async def _set_state(conn: Connection, import_id: str, state: str, **fields: Any) -> None:
    stamp = "started_at" if state == "running" else "finished_at"
    await conn.execute(
        "UPDATE imports SET categorize = coalesce(categorize, '{}') || $1 WHERE id = $2",
        {"state": state, stamp: datetime.now(UTC).isoformat(), **fields},
        import_id,
    )


async def _require_committed(conn: Connection, import_id: str) -> None:
    status = await conn.fetchval("SELECT status FROM imports WHERE id = $1", import_id)
    if status is None:
        raise ValueError(f"No such import {import_id!r}.")
    if status != "committed":
        raise ValueError(f"Only a committed import can be categorized (status is {status!r}).")


async def prepare_categorize(conn: Connection, import_id: str) -> dict[str, Any]:
    """Apply rules and 60-day refunds, then return up to BATCH_PAYEES pending payees."""
    await _require_committed(conn, import_id)
    await rules_mod.apply_rules(conn, import_id)
    pending = await rules_mod.pending_payees(conn, import_id)
    rows = await conn.fetch("SELECT name FROM categories WHERE active ORDER BY name")
    categories = [str(r["name"]) for r in rows]
    labeled, uncategorized = await _counts(conn, import_id)
    if not pending:
        await _set_state(
            conn,
            import_id,
            "done",
            labeled=labeled,
            uncategorized=uncategorized,
            failed_payees=0,
        )
    return {
        "import_id": import_id,
        "status": "needs_answers" if pending else "done",
        "categories": categories,
        "pending_payees": pending[:BATCH_PAYEES],
        "remaining_after_batch": max(0, len(pending) - BATCH_PAYEES),
        "labeled": labeled,
        "uncategorized": uncategorized,
    }


async def apply_categorize_answers(
    conn: Connection, import_id: str, answers: list[Answer]
) -> dict[str, Any]:
    """Save the main agent's payee classifications and return any remaining batch."""
    await _require_committed(conn, import_id)
    rows = await conn.fetch("SELECT id, name FROM categories WHERE active ORDER BY name")
    by_name = {normalize_pattern(r["name"]): (str(r["id"]), str(r["name"])) for r in rows}
    await _save(conn, import_id, answers, by_name)
    pending = await rules_mod.pending_payees(conn, import_id)
    labeled, uncategorized = await _counts(conn, import_id)
    await _set_state(
        conn,
        import_id,
        "done" if not pending else "partial",
        labeled=labeled,
        uncategorized=uncategorized,
        failed_payees=0,
    )
    return {
        "import_id": import_id,
        "status": "needs_answers" if pending else "done",
        "categories": [str(r["name"]) for r in rows],
        "pending_payees": pending[:BATCH_PAYEES],
        "remaining_after_batch": max(0, len(pending) - BATCH_PAYEES),
        "labeled": labeled,
        "uncategorized": uncategorized,
    }


__all__ = ["Answer", "BATCH_PAYEES", "apply_categorize_answers", "prepare_categorize"]

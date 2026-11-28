"""The write tools, as plain Python over the ledger.

Each returns a short model payload plus a card's worth of detail for the UI. Approval is a
PydanticAI concern and lives in the tool wrappers; the functions here only write, through the
same audited `write_group` the REST API uses.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from arno import scheduled_questions as questions_mod
from arno.db.conn import Connection, quote_ident
from arno.engine.money import money
from arno.engine.projection import CardAccount, card_due_date, statement_close
from arno.india.formatting import format_paise
from arno.ledger import accounts as accounts_mod
from arno.ledger import categories as categories_mod
from arno.ledger import goals as goals_mod
from arno.ledger import movements as movements_mod
from arno.ledger import payees as payees_mod
from arno.ledger import schedule_payments
from arno.ledger import schedules as schedules_mod
from arno.ledger import settings as settings_mod
from arno.ledger.audit import undo_group, undo_latest, write_group
from arno.ledger.common import today as ledger_today
from arno.ledger.errors import InvalidLedgerError, LedgerError, NotFoundLedgerError


class ToolInputError(ValueError):
    """A message the model can act on, delivered as ModelRetry by the wrapper."""


def _finite_decimal(value: Any, field: str) -> Decimal:
    if isinstance(value, bool):
        raise ToolInputError(f"{field} must be a number")
    try:
        dec = Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise ToolInputError(f"{field} must be a number") from exc
    if not dec.is_finite():
        raise ToolInputError(f"{field} must be a finite number")
    return dec


def _percent_to_bps(value: Any) -> int:
    """An annual percent as integer basis points, rounded half up like every other amount."""
    dec = _finite_decimal(value, "rate")
    return int((dec * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def _monthly_percent_to_annual_bps(value: Any) -> int:
    """An issuer's monthly percent as annual basis points: 3.5% a month is 4,200 a year."""
    return _percent_to_bps(_finite_decimal(value, "monthly_rate_percent") * 12)


Date = date


class WriteModel(BaseModel):
    """Typed write arguments the model sees; a misspelled field fails instead of doing nothing."""

    model_config = ConfigDict(extra="forbid")


class _MovementBase(WriteModel):
    date: Date | None = None
    note: str | None = None
    description: str | None = None
    upi_id: str | None = None
    upi_ref: str | None = Field(
        default=None,
        max_length=40,
        description="UPI reference number or UTR if visible on a receipt or screenshot.",
    )
    attachment_id: str | None = Field(
        default=None,
        max_length=100,
        description="Photo attachment ID (att_...) this movement came from, if any.",
    )


class Expense(_MovementBase):
    kind: Literal["expense"]
    amount_rupees: Decimal
    payee: str | None = Field(
        default=None,
        description=(
            "The shop or person they named. Leave it out when they named none; never invent a "
            "placeholder."
        ),
    )
    account: str | None = None
    category: str | None = Field(default=None, description="Only if the user named one.")
    category_guess: str | None = Field(default=None, description="Best guess otherwise.")


class Income(_MovementBase):
    kind: Literal["income"]
    amount_rupees: Decimal
    payee: str | None = None
    account: str | None = None


class Transfer(_MovementBase):
    kind: Literal["transfer"]
    amount_rupees: Decimal
    from_account: str
    to_account: str


class SplitPerson(WriteModel):
    name: str
    amount_rupees: Decimal
    expected_date: Date | None = Field(default=None, description="When they will pay, if known.")


class Split(_MovementBase):
    kind: Literal["split"]
    total_rupees: Decimal
    my_share_rupees: Decimal
    people: list[SplitPerson] = Field(min_length=1)
    payee: str | None = None
    account: str | None = None
    category: str | None = Field(default=None, description="Only if the user named one.")
    category_guess: str | None = Field(default=None, description="Best guess otherwise.")


class LoanPayment(_MovementBase):
    kind: Literal["loan"]
    amount_rupees: Decimal
    loan: str
    account: str | None = None


class Refund(_MovementBase):
    kind: Literal["refund"]
    amount_rupees: Decimal
    payee: str
    account: str | None = None
    category: str | None = None


class Settlement(_MovementBase):
    kind: Literal["settlement"]
    amount_rupees: Decimal
    person: str = Field(
        description=(
            "The person on the other side of a debt already in the ledger: a split share or a "
            "loan. Money spent on goods or a service is an expense, not a settlement."
        )
    )
    direction: Literal["they_paid", "i_paid"] = Field(
        default="they_paid", description="Who paid whom."
    )
    account: str | None = None
    expected_date: Date | None = None


Movement = Annotated[
    Expense | Income | Transfer | Split | LoanPayment | Refund | Settlement,
    Field(discriminator="kind"),
]


class ShareChange(WriteModel):
    name: str = Field(description="A person already on the split, by name.")
    amount_rupees: Decimal


class SchedulePaymentChange(WriteModel):
    """Match this movement to one schedule occurrence, or remove that match. Never records money."""

    schedule: str = Field(description="Schedule name or ID.")
    due_date: Date = Field(description="The occurrence's holiday-adjusted ISO due date.")
    action: Literal["link", "unlink"] = "link"
    amount_rupees: Decimal | None = Field(
        default=None, description="A partial payment; omit to use the movement's remaining amount."
    )


class MovementChanges(WriteModel):
    """Changes for `correct_movement`. Omit a field to leave it alone."""

    category: str | None = Field(default=None, description="New category name.")
    payee: str | None = Field(default=None, description="New payee name.")
    note: str | None = Field(default=None, description="New note.")
    expected_date: Date | None = Field(default=None, description="New expected date.")
    one_off: bool | None = Field(
        default=None,
        description=(
            "true for a payment that won't recur, such as a medical bill or an appliance, so "
            "the projection stops expecting it again"
        ),
    )
    date: Date | None = Field(default=None, description="New movement date.")
    amount_rupees: Decimal | None = Field(default=None, description="New amount in rupees.")
    my_share_rupees: Decimal | None = Field(
        default=None,
        description="A split's new share of mine. Name each person's share too.",
    )
    shares: list[ShareChange] | None = Field(
        default=None,
        description=(
            "A split's new share for each person on it. Leave out only when the split was equal "
            "and the new total is split equally."
        ),
    )
    account: str | None = Field(default=None, description="New account name.")
    transfer_account: str | None = Field(
        default=None,
        description="Convert an expense or income into a transfer with this other account.",
    )
    delete: bool = Field(default=False, description="Delete the movement; undo restores it.")
    schedule_payment: SchedulePaymentChange | None = Field(
        default=None,
        description=(
            "Match this movement to a schedule occurrence (or unmatch it) instead of changing "
            "it. A match must be due within 31 days after the movement's date. Pass it alone."
        ),
    )


class AccountSetup(WriteModel):
    """An account add or a partial update.

    On add, `name` is required. A card also needs `credit_limit_rupees`, `statement_day`, and
    `due_day`. On update, pass only the fields that change.
    """

    name: str | None = Field(
        default=None, description="Required to add; on update, the existing account's name."
    )
    new_name: str | None = None
    kind: Literal["bank", "card", "cash", "wallet", "loan", "asset"] | None = Field(
        default=None, description="Required to add; defaults to bank."
    )
    institution: str | None = None
    last4: str | None = Field(default=None, description="Optional; last four digits only.")
    opening_balance_rupees: Decimal | None = Field(
        default=None,
        description=(
            "Only a balance the user states, on add; omit it if unknown. For a card, what they "
            "owe (negative when the card is in credit); for a loan, the amount still owed."
        ),
    )
    as_of: Date | None = None
    liquid: bool | None = None
    credit_limit_rupees: Decimal | None = Field(
        default=None,
        description="Card only, required on add: the positive limit in rupees. Never guess it.",
    )
    statement_day: int | None = Field(
        default=None, description="Card only, required on add: statement day, 1-31."
    )
    due_day: int | None = Field(
        default=None, description="Card only, required on add: due day, 1-31."
    )
    emi_rate_percent: Decimal | None = Field(
        default=None,
        ge=Decimal("0"),
        le=Decimal("100"),
        description=(
            "Card only, when the offer states it: the EMI's annual interest rate in percent. "
            "Leave it out rather than guessing."
        ),
    )
    emi_fee_paise: int | None = Field(
        default=None,
        ge=0,
        description="Card only, when stated: the EMI's processing fee in paise.",
    )
    finance_rate_percent: Decimal | None = Field(
        default=None,
        ge=Decimal("0"),
        le=Decimal("8.33"),
        description=(
            "Card only, when the issuer states it: the card's finance charge in percent a month, "
            "as the issuer states it (3.5 means 3.5% a month, at most 8.33% a month). Leave it "
            "out rather than guessing."
        ),
    )
    min_due_percent: Decimal | None = Field(
        default=None,
        ge=Decimal("0"),
        le=Decimal("100"),
        description=(
            "Card only, when the issuer states it: the minimum due in percent of the statement "
            "balance (5 means 5%)."
        ),
    )
    min_due_floor_paise: int | None = Field(
        default=None,
        ge=0,
        description="Card only, when stated: the minimum-due floor in paise.",
    )
    rate_percent: Decimal | None = None
    tenure_months: int | None = None
    active: bool | None = None


class BalanceSetup(WriteModel):
    account: str
    balance_rupees: Decimal = Field(
        description=(
            "The stated balance in rupees. For a card, what they owe: positive when they owe, "
            "negative when the card is in credit. For a loan, the amount still owed (positive)."
        )
    )
    as_of: Date | None = None


class ScheduleSetup(WriteModel):
    name: str | None = None
    new_name: str | None = None
    kind: (
        Literal[
            "income_fixed",
            "income_variable",
            "income_oneoff",
            "obligation",
            "instalment",
            "goal_contribution",
        ]
        | None
    ) = None
    subtype: (
        Literal["rent", "emi", "subscription", "insurance", "family_transfer", "other"] | None
    ) = None
    amount_rupees: Decimal | None = None
    account: str | None = None
    category: str | None = None
    rule: str | None = Field(
        default=None, description="iCalendar RRULE, e.g. FREQ=MONTHLY;BYMONTHDAY=5."
    )
    starts: Date | None = None
    ends: Date | None = None
    confirmed: bool | None = None
    holiday_adjust: Literal["none", "next", "previous"] | None = None
    active: bool | None = None


class GoalSetup(WriteModel):
    name: str | None = None
    new_name: str | None = None
    target_rupees: Decimal | None = None
    deadline: Date | None = None
    priority: int | None = Field(default=None, ge=1, le=5)
    status: Literal["active", "achieved", "paused", "abandoned"] | None = None


class CategorySetup(WriteModel):
    name: str | None = None
    new_name: str | None = None
    reducible: bool | None = None


class PayeeSetup(WriteModel):
    name: str | None = None
    new_name: str | None = None
    kind: Literal["person", "merchant", "organization"] | None = None
    upi_id: str | None = None
    default_category: str | None = None
    create_person_account: bool | None = None
    active: bool | None = None


class SettingsSetup(WriteModel):
    floor_rupees: Decimal | None = Field(default=None, description="Minimum balance to keep.")
    base_currency: str | None = None
    time_zone: str | None = None
    default_horizon_days: int | None = None
    notification_time: str | None = None
    weekly_briefing_dow: int | None = Field(default=None, ge=0, le=6)
    reminder_lead_days: int | None = Field(default=None, ge=0, le=30)
    display_name: str | None = None


class ScheduledQuestionSetup(WriteModel):
    prompt: str | None = None
    rule: str | None = None
    id: str | None = None


class PreferenceSetup(WriteModel):
    """A lasting preference, fact, or rule about the user.

    add: `text` is required; pass `kind` and a stable `subject`. update: `id` plus the new `text`
    or `kind`. archive: `id`, or `text` to match the memory exactly.
    """

    id: str | None = None
    text: str | None = None
    kind: Literal["preference", "fact", "rule"] | None = None
    subject: str | None = None


class BaselineSetup(WriteModel):
    category: str
    amount_per_day_rupees: Decimal


SetupData = Annotated[
    PreferenceSetup
    | AccountSetup
    | BalanceSetup
    | ScheduleSetup
    | GoalSetup
    | CategorySetup
    | PayeeSetup
    | SettingsSetup
    | ScheduledQuestionSetup
    | BaselineSetup,
    Field(union_mode="left_to_right"),
]


# `amount_paise` columns are BIGINT. Reject earlier, with words the model can retry on.
MAX_PAISE = 9_223_372_036_854_775_807


def _decimal_paise(value: Any, field: str) -> int:
    """Rupees to whole paise, exact: sub-paise input rounds half up, like engine/money.py."""
    if value is None:
        raise ToolInputError(f"{field} is required")
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise ToolInputError(f"{field} must be a number of rupees") from exc
    if not amount.is_finite():
        raise ToolInputError(f"{field} must be a finite number of rupees")
    paise = int((amount * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    if abs(paise) > MAX_PAISE:
        raise ToolInputError(f"{field} is too large")
    return paise


def _rupees(value: Any, field: str = "amount") -> int:
    """A positive rupee amount as paise."""
    paise = _decimal_paise(value, field)
    if paise <= 0:
        raise ToolInputError(f"{field} must be positive")
    return paise


def _balance_rupees(value: Any, field: str = "balance_rupees") -> int:
    """A signed rupee balance as paise: an overdrawn bank account is negative."""
    return _decimal_paise(value, field)


def _stated_balance_paise(value: Any, kind: str, field: str = "balance_rupees") -> int:
    """A stated balance as the ledger stores it.

    A card's or loan's ledger balance is a liability, so the number the user says is what they owe
    and the ledger holds it negative. A negative number from the user therefore means the account
    is in credit (an overpayment), never "negative debt". A loan is never in credit, so that sign
    is refused rather than silently reversed.
    """
    paise = _balance_rupees(value, field)
    if kind not in {"card", "loan"}:
        return paise
    if paise < 0 and kind == "loan":
        raise ToolInputError(
            "A loan's balance is what you still owe, so it cannot be a credit. State the amount "
            "owed as a positive number, or 0 if it is paid off."
        )
    return -paise


def _date(value: Any) -> date | None:
    if value in (None, ""):
        return None
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value))
    except ValueError as exc:
        raise ToolInputError(f"{value!r} is not an ISO date") from exc


async def resolve_account_id(conn: Connection, name: str | None) -> str:
    if not name:
        raise ToolInputError("which account?")
    rows = await conn.fetch(
        "SELECT id, name FROM v_accounts WHERE active AND lower(name) = lower($1) "
        "ORDER BY name LIMIT 2",
        name,
    )
    row = rows[0] if rows else None
    if len(rows) > 1:
        raise ToolInputError(f"{name!r} names more than one account; pass the account's ID instead")
    if row is None:
        row = await conn.fetchrow("SELECT id, name FROM v_accounts WHERE id = $1 AND active", name)
    if row is None:
        archived = await conn.fetchrow(
            "SELECT name FROM v_accounts WHERE lower(name) = lower($1) OR id = $2 LIMIT 1",
            name,
            name,
        )
        if archived is not None:
            raise ToolInputError(
                f"{archived['name']} is archived — reactivate it or pick another account. "
                f"Spendable accounts: {await _spendable_names(conn)}"
            )
        raise ToolInputError(f"No account named {name!r}. Accounts: {await _spendable_names(conn)}")
    return str(row["id"])


async def _spendable_names(conn: Connection) -> str:
    """The active accounts money can actually move through, for a refusal to name."""
    rows = await conn.fetch(
        "SELECT name FROM v_accounts WHERE active AND kind IN ('bank','cash','wallet','card') "
        "ORDER BY name"
    )
    return ", ".join(str(row["name"]) for row in rows)


async def _resolve_category_id(conn: Connection, name: str | None) -> str | None:
    if not name:
        return None
    row = await conn.fetchrow(
        "SELECT id FROM categories WHERE active AND lower(name) = lower($1) LIMIT 1", name
    )
    if row is None:
        rows = await conn.fetch("SELECT name FROM categories WHERE active ORDER BY name")
        names = ", ".join(row["name"] for row in rows)
        raise ToolInputError(f"No category named {name!r}. Categories: {names}")
    return str(row["id"])


async def resolve_payee(
    conn: Connection,
    name: str,
    *,
    kind: str = "merchant",
    upi_id: str | None = None,
    match_hash: str | None = None,
    outside_text: bool = False,
    actor: str = "agent",
    group_id: str | None = None,
) -> dict[str, Any]:
    if not name or not name.strip():
        raise ToolInputError("a payee is required")
    name = name.strip()
    # One read-only lookup, shared with the duplicate check: a name that already has a payee
    # never creates a second one, and the check that decides this writes nothing.
    row = await _find_payee(conn, name, upi_id=upi_id)
    if row is not None:
        return row
    return await payees_mod.create_payee(
        conn,
        display_name=name,
        kind=kind,
        upi_id=upi_id,
        match_hash=match_hash,
        outside_text=outside_text,
        actor=actor,
        group_id=group_id,
    )


async def _find_payee(
    conn: Connection, name: str | None, *, upi_id: str | None = None
) -> dict[str, Any] | None:
    """Look up an existing payee without creating one, for checks that must write nothing."""
    if not name or not name.strip():
        return None
    if upi_id:
        return await conn.fetchrow(
            "SELECT * FROM payees WHERE active AND lower(upi_id) = lower($1) "
            "ORDER BY display_name LIMIT 1",
            upi_id,
        )
    return await conn.fetchrow(
        "SELECT * FROM payees WHERE active AND lower(display_name) = lower($1) "
        "ORDER BY display_name LIMIT 1",
        name.strip(),
    )


async def _is_category_name(conn: Connection, name: str) -> bool:
    """A category name is not a merchant: "Groceries" came from a description, not a shop."""
    row = await conn.fetchrow(
        "SELECT 1 FROM categories WHERE active AND lower(name) = lower($1) LIMIT 1", name
    )
    return row is not None


async def _is_placeholder_payee(conn: Connection, name: str) -> bool:
    """A name that names nobody: a category name, or a generic word like "Unknown shop"."""
    return payees_mod.is_placeholder_name(name) or await _is_category_name(conn, name)


async def _usual_account(conn: Connection, payee_id: str) -> str | None:
    row = await conn.fetchrow(
        """
        SELECT fa.id, count(*) AS n
        FROM movement_legs ml
        JOIN v_accounts fa ON fa.id = ml.from_account_id
        WHERE ml.payee_id = $1 AND fa.active AND fa.kind IN ('bank', 'cash', 'wallet', 'card')
        GROUP BY fa.id, fa.name
        ORDER BY n DESC, fa.name
        LIMIT 1
        """,
        payee_id,
    )
    return str(row["id"]) if row else None


async def _default_account(conn: Connection, payee_id: str | None) -> str:
    if payee_id:
        usual = await _usual_account(conn, payee_id)
        if usual:
            return usual
    rows = await conn.fetch("SELECT id, name FROM v_accounts WHERE active AND liquid ORDER BY name")
    if len(rows) == 1:
        return str(rows[0]["id"])
    if not rows:
        raise ToolInputError("which account? No liquid account exists yet.")
    everyday = await _everyday_account(conn)
    if everyday:
        return everyday
    raise ToolInputError(
        "which account? Liquid accounts: " + ", ".join(row["name"] for row in rows)
    )


async def _everyday_account(conn: Connection) -> str | None:
    """The liquid account the user moves money from most, for a payee with no history."""
    row = await conn.fetchrow(
        """
        SELECT fa.id, count(*) AS n
        FROM movement_legs ml
        JOIN v_accounts fa ON fa.id = ml.from_account_id
        JOIN movements m ON m.id = ml.movement_id
        WHERE fa.active AND fa.liquid AND m.kind IN ('expense', 'refund')
        GROUP BY fa.id, fa.name
        ORDER BY n DESC, fa.name
        LIMIT 1
        """
    )
    return str(row["id"]) if row else None


async def _possible_duplicate(
    conn: Connection,
    *,
    account_id: str,
    amount_paise: int,
    payee_id: str | None,
    exclude_keys: Sequence[str] = (),
    when: date | None = None,
    upi_ref: str | None = None,
) -> dict[str, Any] | None:
    row = await conn.fetchrow(
        """
        SELECT m.id, m.date, m.description
        FROM movements m
        JOIN movement_legs ml ON ml.movement_id = m.id
        JOIN accounts fa ON fa.id = ml.from_account_id
        -- Match the movement itself, not one capture kind. Chat, photo, voice and woken
        -- writes (which have no capture row at all) all count as a possible duplicate.
        WHERE m.kind = 'expense'
          AND ($1::text[] IS NULL OR m.idempotency_key IS NULL
               OR NOT (m.idempotency_key = ANY($1::text[])))
          AND fa.id = $2
          AND ml.amount_paise = $3
          AND ml.payee_id IS NOT DISTINCT FROM $4
          AND (($5::date IS NOT NULL AND m.date = $5)
               OR m.created_at > now() - interval '10 minutes')
          AND NOT EXISTS (
              SELECT 1 FROM captures c
              WHERE c.movement_id = m.id
                AND c.upi_ref IS NOT NULL
                AND $6::text IS NOT NULL
                AND c.upi_ref <> $6
          )
        ORDER BY m.created_at DESC LIMIT 1
        """,
        list(exclude_keys) or None,
        account_id,
        amount_paise,
        payee_id,
        when,
        upi_ref,
    )
    if row is None:
        return None
    return {
        "movement_id": row["id"],
        "date": row["date"].isoformat(),
        "summary": row["description"],
    }


def _card(kind: str, **values: Any) -> dict[str, Any]:
    return {"card": kind, **values}


def _required(data: dict[str, Any], key: str, label: str) -> Any:
    value = data.get(key)
    if value is None or (isinstance(value, str) and not value.strip()):
        raise ToolInputError(f"{label} is required")
    return value


async def _audited_undo_id(conn: Connection, undo_id: str | None) -> str | None:
    """Only an undo group with a real change gets an undo button."""
    if not undo_id:
        return None
    row = await conn.fetchrow("SELECT 1 FROM undo_log WHERE id = $1", undo_id)
    return undo_id if row else None


def _card_bill(card: dict[str, Any], spent_on: date) -> dict[str, str] | None:
    """The statement a card purchase lands on, from the engine's own card cycle."""
    if card["statement_day"] is None or card["due_day"] is None:
        return None
    engine_card = CardAccount(
        id=str(card["id"]),
        name=str(card["name"]),
        statement_day=int(card["statement_day"]),
        due_day=int(card["due_day"]),
        outstanding_paise=0,
        credit_limit_paise=int(card["credit_limit_paise"] or 0),
    )
    return {
        "statement_close": statement_close(engine_card, spent_on).isoformat(),
        "due_date": card_due_date(engine_card, spent_on).isoformat(),
    }


def _movement_summary(result: dict[str, Any], amount_paise: int) -> str:
    transfers = result.get("transfers") or []
    if not transfers:
        return str(result.get("description") or "Recorded")
    first = transfers[0]
    text = money(amount_paise)["text"] if money(amount_paise) else ""
    if result.get("kind") == "expense":
        who = first.get("payee_name")
        # An unnamed shop says nothing: "to Food & Dining" would name a category as a merchant.
        line = (
            f"{text} to {who} from {first.get('from_name')}"
            if who
            else f"{text} from {first.get('from_name')}"
        )
        if first.get("category_name"):
            line += f", {first['category_name']}"
        return line
    if result.get("kind") == "income":
        who = first.get("payee_name") or first.get("from_name")
        return f"{text} into {first.get('to_name')} from {who}"
    return str(result.get("description") or "Recorded")


def _clean_upi_ref(value: str | None) -> str | None:
    """Normalize a printed UTR/UPI reference: drop spaces and punctuation, cap the length."""
    if not value:
        return None
    cleaned = "".join(ch for ch in str(value) if ch.isalnum() or ch in "._/-")[:40]
    return cleaned or None


async def _resolve_evidence(
    conn: Connection,
    *,
    attachment_id: str | None,
    upi_ref: str | None,
    default_kind: str,
    default_ref: str | None,
    message_id: str | None,
) -> dict[str, Any] | None:
    cleaned_upi = _clean_upi_ref(upi_ref)
    if attachment_id:
        exists = await conn.fetchval(
            "SELECT 1 FROM attachments WHERE id = $1 AND kind = 'photo' "
            "AND data IS NOT NULL AND purged_at IS NULL",
            attachment_id,
        )
        if not exists:
            raise ToolInputError(f"Unknown photo attachment {attachment_id!r}")
        evidence: dict[str, Any] = {"kind": "photo", "ref": attachment_id}
        if cleaned_upi:
            evidence["upi_ref"] = cleaned_upi
        return evidence
    ref = default_ref or message_id
    if not ref and not cleaned_upi:
        return None
    evidence = {"kind": default_kind, "ref": ref}
    if cleaned_upi:
        evidence["upi_ref"] = cleaned_upi
    return evidence


def _batch_item(
    *,
    kind: str,
    result: dict[str, Any],
    amount_paise: int,
    summary: str,
) -> dict[str, Any]:
    transfers = result.get("transfers") or []
    first = transfers[0] if transfers else {}
    account_name = first.get("from_name")
    if kind in {"income", "refund"}:
        account_name = first.get("to_name")
    elif kind == "settlement" and first.get("from_kind") == "person":
        account_name = first.get("to_name")
    elif kind == "transfer" and first.get("to_name"):
        account_name = f"{first.get('from_name')} -> {first.get('to_name')}"
    return {
        "movement_id": result["id"],
        "date": result["date"],
        "kind": kind,
        "payee": first.get("payee_name"),
        "description": result["description"],
        "account": account_name,
        "category": first.get("category_name"),
        "amount": money(amount_paise),
        "summary": summary,
    }


async def _record_one_in_group(
    conn: Connection,
    movement: dict[str, Any],
    *,
    group_id: str,
    idempotency_key: str | None,
    message_id: str | None,
    not_duplicate: bool,
    capture_kind: str,
    capture_ref: str | None,
    default_attachment_id: str | None = None,
) -> tuple[dict[str, Any], int, str]:
    kind = str(movement.get("kind") or "expense")
    when = _date(movement.get("date"))
    note = movement.get("note")
    description = movement.get("description")
    payee_name = movement.get("payee") or movement.get("person")
    attachment_id = movement.get("attachment_id") or default_attachment_id
    evidence = await _resolve_evidence(
        conn,
        attachment_id=str(attachment_id) if attachment_id else None,
        upi_ref=movement.get("upi_ref"),
        default_kind=capture_kind,
        default_ref=capture_ref,
        message_id=message_id,
    )

    async def create_payee_once() -> dict[str, Any] | None:
        # A generic name names no merchant and no person: no payee is created from it, so unnamed
        # spending never piles up under one invented shop. A settlement then names nobody, and the
        # tool asks who, which is the honest answer.
        if not payee_name or await _is_placeholder_payee(conn, str(payee_name)):
            return None
        return await resolve_payee(
            conn,
            str(payee_name),
            # A settlement names the person on the other side; a split's payee is the vendor.
            kind="person" if kind == "settlement" else "merchant",
            upi_id=movement.get("upi_id"),
            group_id=group_id,
        )

    payee = None
    placeholder = bool(payee_name) and await _is_placeholder_payee(conn, str(payee_name))
    existing = (
        await _find_payee(conn, payee_name, upi_id=movement.get("upi_id"))
        if payee_name and not placeholder
        else None
    )
    existing_id = str(existing["id"]) if existing is not None else None
    # A name that has no payee row yet cannot have a prior movement to duplicate.
    payee_is_new = bool(payee_name) and not placeholder and existing is None
    if kind != "expense":
        payee = await create_payee_once()
    payee_id: str | None = payee["id"] if payee is not None else None

    if kind == "expense":
        amount = _rupees(movement.get("amount_rupees"))
        account_id = (
            await resolve_account_id(conn, movement.get("account"))
            if movement.get("account")
            else await _default_account(conn, existing_id)
        )
        # Check the duplicate before any payee exists: a refusal then writes nothing at all.
        if not not_duplicate and not payee_is_new:
            match = await _possible_duplicate(
                conn,
                account_id=account_id,
                amount_paise=amount,
                payee_id=existing_id,
                exclude_keys=(idempotency_key,) if idempotency_key else (),
                upi_ref=_clean_upi_ref(movement.get("upi_ref")),
            )
            if match is not None:
                return {"status": "possible_duplicate", "existing": match}, 0, ""
        payee = await create_payee_once()
        payee_id = payee["id"] if payee is not None else None
        result = await movements_mod.record_expense(
            conn,
            account_id=account_id,
            amount_paise=amount,
            description=description,
            payee_id=payee_id,
            category_id=await _resolve_category_id(conn, movement.get("category")),
            category_guess_id=await _resolve_category_id(conn, movement.get("category_guess")),
            date=when,
            note=note,
            idempotency_key=idempotency_key,
            capture=evidence,
            actor="agent",
            message_id=message_id,
            group_id=group_id,
        )
        summary = _movement_summary(result, amount)
        account_row = await conn.fetchrow("SELECT * FROM accounts WHERE id = $1", account_id)
        bill = (
            _card_bill(dict(account_row), date.fromisoformat(result["date"]))
            if account_row is not None and account_row["kind"] == "card"
            else None
        )
        if bill is not None:
            # The agent must quote the engine's cycle, not its own idea of the bill date.
            summary = f"{summary} · bill due {bill['due_date']}"
        return (
            {
                "status": "recorded",
                "movement_id": result["id"],
                "undo_id": result["undo_id"],
                "date": result["date"],
                "summary": summary,
                "transfers": result["transfers"],
                "account_source": "stated" if movement.get("account") else "usual",
                "category_source": result.get("category_source", "none"),
                "card_bill": bill,
                "card": _card(
                    "movement",
                    title="Logged",
                    summary=summary,
                    amount=money(amount),
                    undo_id=result["undo_id"],
                    card_bill=bill,
                    movement=result,
                ),
            },
            amount,
            summary,
        )

    if kind == "income":
        amount = _rupees(movement.get("amount_rupees"))
        account_id = (
            await resolve_account_id(conn, movement.get("account"))
            if movement.get("account")
            else await _default_account(conn, payee_id)
        )
        result = await movements_mod.record_income(
            conn,
            account_id=account_id,
            amount_paise=amount,
            description=description,
            payee_id=payee_id,
            date=when,
            note=note,
            idempotency_key=idempotency_key,
            capture=evidence,
            actor="agent",
            message_id=message_id,
            group_id=group_id,
        )
        return (
            {
                "status": "recorded",
                "movement_id": result["id"],
                "undo_id": result["undo_id"],
                "date": result["date"],
                "summary": result["description"],
                "transfers": result["transfers"],
                "card": _card(
                    "movement",
                    title="Logged income",
                    summary=result["description"],
                    amount=money(amount),
                    undo_id=result["undo_id"],
                ),
            },
            amount,
            str(result["description"]),
        )

    if kind == "transfer":
        amount = _rupees(movement.get("amount_rupees"))
        result = await movements_mod.record_transfer(
            conn,
            from_account_id=await resolve_account_id(conn, movement.get("from_account")),
            to_account_id=await resolve_account_id(conn, movement.get("to_account")),
            amount_paise=amount,
            description=description,
            date=when,
            note=note,
            idempotency_key=idempotency_key,
            capture=evidence,
            actor="agent",
            message_id=message_id,
            group_id=group_id,
        )
        return (
            {
                "status": "recorded",
                "movement_id": result["id"],
                "undo_id": result["undo_id"],
                "date": result["date"],
                "summary": result["description"],
                "transfers": result["transfers"],
                "card": _card(
                    "movement",
                    title="Transferred",
                    summary=result["description"],
                    amount=money(amount),
                    undo_id=result["undo_id"],
                ),
            },
            amount,
            str(result["description"]),
        )

    if kind == "split":
        total = _rupees(movement.get("total_rupees"), "total_rupees")
        my_share = _balance_rupees(movement.get("my_share_rupees"), "my_share_rupees")
        if my_share < 0:
            raise ToolInputError("my_share_rupees cannot be negative")
        people = []
        for person in movement.get("people") or []:
            if isinstance(person, dict):
                name = person.get("name")
                amount = _rupees(person.get("amount_rupees"), "a person's share")
                expected = _date(person.get("expected_date"))
            else:
                name, amount, expected = str(person), 0, None
            if not name or not amount:
                raise ToolInputError("a split names each person and their share")
            # Money owed by "someone" can never be collected or settled: ask who it is.
            if await _is_placeholder_payee(conn, str(name)):
                raise ToolInputError(f"{name!r} isn't a person; ask who owes this share")
            other = await resolve_payee(
                conn,
                str(name),
                kind="person",
                group_id=group_id,
            )
            people.append(
                {"payee_id": other["id"], "amount_paise": amount, "expected_date": expected}
            )
        if not people:
            raise ToolInputError("a split needs at least one person")
        account_id = (
            await resolve_account_id(conn, movement.get("account"))
            if movement.get("account")
            else await _default_account(conn, payee_id)
        )
        result = await movements_mod.record_split(
            conn,
            account_id=account_id,
            my_share_paise=my_share,
            people=people,
            total_paise=total,
            description=description,
            payee_id=payee_id,
            category_id=await _resolve_category_id(conn, movement.get("category")),
            category_guess_id=await _resolve_category_id(conn, movement.get("category_guess")),
            date=when,
            note=note,
            idempotency_key=idempotency_key,
            capture=evidence,
            actor="agent",
            message_id=message_id,
            group_id=group_id,
        )
        return (
            {
                "status": "recorded",
                "movement_id": result["id"],
                "undo_id": result["undo_id"],
                "date": result["date"],
                "summary": result["description"],
                "transfers": result["transfers"],
                "card": _card(
                    "movement",
                    title="Split logged",
                    summary=result["description"],
                    amount=money(total),
                    undo_id=result["undo_id"],
                ),
            },
            total,
            str(result["description"]),
        )

    if kind == "loan":
        amount = _rupees(movement.get("amount_rupees"))
        loan_id = await resolve_account_id(conn, movement.get("loan"))
        loan = await conn.fetchrow("SELECT * FROM accounts WHERE id = $1", loan_id)
        if loan is None or loan["kind"] != "loan":
            raise ToolInputError("a loan payment names a loan account")
        principal, interest = await movements_mod.loan_payment_parts(
            conn, loan, amount, on=when or ledger_today()
        )
        # A loan with no rate has unknown interest: record it as principal, but say so instead
        # of implying the payment was all principal by fact.
        warning = None
        if not loan["rate_bps"]:
            warning = (
                f"Interest is unknown: {loan['name']} has no rate on file, so all "
                f"{money(amount)['text']} was recorded as principal and the outstanding "
                f"balance may be overstated. Ask for the loan's rate or this payment's "
                f"interest part."
            )
        account_id = (
            await resolve_account_id(conn, movement.get("account"))
            if movement.get("account")
            else await _default_account(conn, payee_id)
        )
        result = await movements_mod.record_loan_payment(
            conn,
            account_id=account_id,
            loan_account_id=loan_id,
            amount_paise=amount,
            principal_paise=principal,
            interest_paise=interest,
            description=description,
            date=when,
            note=note,
            idempotency_key=idempotency_key,
            capture=evidence,
            actor="agent",
            message_id=message_id,
            group_id=group_id,
        )
        summary = str(result["description"])
        payload: dict[str, Any] = {
            "status": "recorded",
            "movement_id": result["id"],
            "undo_id": result["undo_id"],
            "date": result["date"],
            "summary": summary,
            "transfers": result["transfers"],
            "principal_paise": principal,
            "interest_paise": interest,
            "card": _card(
                "movement",
                title="Loan payment logged",
                summary=f"{summary} · {warning}" if warning else summary,
                amount=money(amount),
                undo_id=result["undo_id"],
            ),
        }
        if warning:
            payload["note"] = warning
        return payload, amount, summary

    if kind == "refund":
        amount = _rupees(movement.get("amount_rupees"))
        account_id = (
            await resolve_account_id(conn, movement.get("account"))
            if movement.get("account")
            else await _default_account(conn, payee_id)
        )
        result = await movements_mod.record_refund(
            conn,
            account_id=account_id,
            amount_paise=amount,
            description=description,
            payee_id=payee_id,
            category_id=await _resolve_category_id(conn, movement.get("category")),
            date=when,
            note=note,
            idempotency_key=idempotency_key,
            capture=evidence,
            actor="agent",
            message_id=message_id,
            group_id=group_id,
        )
        return (
            {
                "status": "recorded",
                "movement_id": result["id"],
                "undo_id": result["undo_id"],
                "date": result["date"],
                "summary": result["description"],
                "transfers": result["transfers"],
                "card": _card(
                    "movement",
                    title="Refund logged",
                    summary=result["description"],
                    amount=money(amount),
                    undo_id=result["undo_id"],
                ),
            },
            amount,
            str(result["description"]),
        )

    if kind == "settlement":
        amount = _rupees(movement.get("amount_rupees"))
        if payee_id is None:
            raise ToolInputError("a settlement names a person")
        account_id = (
            await resolve_account_id(conn, movement.get("account"))
            if movement.get("account")
            else await _default_account(conn, payee_id)
        )
        result = await movements_mod.record_settlement(
            conn,
            account_id=account_id,
            payee_id=payee_id,
            amount_paise=amount,
            direction=movement.get("direction") or "they_paid",
            expected_date=_date(movement.get("expected_date")),
            description=description,
            date=when,
            note=note,
            idempotency_key=idempotency_key,
            capture=evidence,
            actor="agent",
            message_id=message_id,
            group_id=group_id,
        )
        return (
            {
                "status": "recorded",
                "movement_id": result["id"],
                "undo_id": result["undo_id"],
                "date": result["date"],
                "summary": result["description"],
                "transfers": result["transfers"],
                "card": _card(
                    "movement",
                    title="Settlement logged",
                    summary=result["description"],
                    amount=money(amount),
                    undo_id=result["undo_id"],
                ),
            },
            amount,
            str(result["description"]),
        )

    raise ToolInputError(f"unknown movement kind {kind!r}")


async def record_movement(
    conn: Connection,
    movement: dict[str, Any],
    *,
    message_id: str | None,
    conversation_id: str | None,
    not_duplicate: bool = False,
    capture_kind: str = "chat",
    capture_ref: str | None = None,
    attachment_id: str | None = None,
) -> dict[str, Any]:
    del conversation_id
    tool_call_id = movement.get("tool_call_id")
    # A woken turn has no message id; the tool call id alone still makes its retry idempotent.
    idempotency_key = (
        f"{message_id}:{tool_call_id}"
        if message_id
        else (str(tool_call_id) if tool_call_id else None)
    )
    async with write_group(conn, actor="agent", message_id=message_id) as group:
        payload, _amount, _summary = await _record_one_in_group(
            conn,
            movement,
            group_id=group.group_id,
            idempotency_key=idempotency_key,
            message_id=message_id,
            not_duplicate=not_duplicate,
            capture_kind=capture_kind,
            capture_ref=capture_ref,
            default_attachment_id=attachment_id,
        )
        return payload


async def record_movements(
    conn: Connection,
    movements: list[dict[str, Any]],
    *,
    message_id: str | None,
    conversation_id: str | None,
    not_duplicate: bool = False,
    capture_kind: str = "chat",
    capture_ref: str | None = None,
    attachment_id: str | None = None,
    tool_call_id: str | None = None,
) -> dict[str, Any]:
    """Atomically record a batch of 1-50 movements in a single write group with one Undo."""
    if not movements:
        raise ToolInputError("Pass at least one movement to record_movements.")
    if len(movements) > 50:
        raise ToolInputError("At most 50 movements can be recorded in one batch.")
    if len(movements) == 1:
        # One movement keeps its own card, duplicate check, and undo.
        return await record_movement(
            conn,
            movement={**movements[0], "tool_call_id": tool_call_id},
            message_id=message_id,
            conversation_id=conversation_id,
            not_duplicate=not_duplicate,
            capture_kind=capture_kind,
            capture_ref=capture_ref,
            attachment_id=attachment_id,
        )

    base_key = (
        f"{message_id}:{tool_call_id}"
        if message_id and tool_call_id
        else (message_id or (str(tool_call_id) if tool_call_id else None))
    )
    batch_keys = [f"{base_key}:{index}" for index in range(len(movements))] if base_key else []

    async with write_group(conn, actor="agent", message_id=message_id) as group:
        if not not_duplicate:
            duplicates: list[dict[str, Any]] = []
            for index, item in enumerate(movements):
                if str(item.get("kind") or "expense") != "expense":
                    continue
                amount = _rupees(item.get("amount_rupees"))
                payee_name = item.get("payee") or item.get("person")
                placeholder = bool(payee_name) and await _is_placeholder_payee(
                    conn, str(payee_name)
                )
                existing = (
                    await _find_payee(conn, payee_name, upi_id=item.get("upi_id"))
                    if payee_name and not placeholder
                    else None
                )
                existing_id = str(existing["id"]) if existing is not None else None
                payee_is_new = bool(payee_name) and not placeholder and existing is None
                if payee_is_new:
                    continue
                account_id = (
                    await resolve_account_id(conn, item.get("account"))
                    if item.get("account")
                    else await _default_account(conn, existing_id)
                )
                when = _date(item.get("date")) or ledger_today()
                match = await _possible_duplicate(
                    conn,
                    account_id=account_id,
                    amount_paise=amount,
                    payee_id=existing_id,
                    exclude_keys=batch_keys,
                    when=when,
                    upi_ref=_clean_upi_ref(item.get("upi_ref")),
                )
                if match is not None:
                    duplicates.append({"index": index, "existing": match})
            if duplicates:
                return {"status": "possible_duplicate", "duplicates": duplicates}

        results: list[dict[str, Any]] = []
        items: list[dict[str, Any]] = []
        total_outflow_paise = 0
        total_inflow_paise = 0

        for index, item in enumerate(movements):
            item_key = batch_keys[index] if batch_keys else None
            payload, amount_paise, summary = await _record_one_in_group(
                conn,
                item,
                group_id=group.group_id,
                idempotency_key=item_key,
                message_id=message_id,
                not_duplicate=True,
                capture_kind=capture_kind,
                capture_ref=capture_ref,
                default_attachment_id=attachment_id,
            )
            kind = str(item.get("kind") or "expense")
            if kind in {"expense", "split", "loan"} or (
                kind == "settlement" and (item.get("direction") or "they_paid") == "i_paid"
            ):
                total_outflow_paise += amount_paise
            elif kind in {"income", "refund"} or (
                kind == "settlement" and (item.get("direction") or "they_paid") == "they_paid"
            ):
                total_inflow_paise += amount_paise

            # Reuse _finish-shaped fields from the inner call without emitting N separate cards.
            card_payload = payload.pop("card", None) or {}
            movement_data = card_payload.get("movement") or {
                "id": payload["movement_id"],
                "date": payload["date"],
                "description": item.get("description") or summary,
                "transfers": payload.get("transfers") or [],
            }
            items.append(
                _batch_item(
                    kind=kind,
                    result=movement_data,
                    amount_paise=amount_paise,
                    summary=summary,
                )
            )
            results.append(payload)

        outflow = money(total_outflow_paise) if total_outflow_paise else None
        inflow = money(total_inflow_paise) if total_inflow_paise else None
        title = (
            f"Logged {len(items)} movement" if len(items) == 1 else f"Logged {len(items)} movements"
        )
        return {
            "status": "recorded",
            "count": len(items),
            "undo_id": group.group_id,
            "total_outflow": outflow,
            "total_inflow": inflow,
            "movements": results,
            "card": _card(
                "movements_batch",
                title=title,
                count=len(items),
                total_outflow=outflow,
                total_inflow=inflow,
                items=items,
                undo_id=group.group_id,
            ),
        }


async def correct_movement(
    conn: Connection,
    *,
    movement_id: str,
    changes: dict[str, Any],
    scope: str = "this",
    message_id: str | None = None,
) -> dict[str, Any]:
    link = changes.get("schedule_payment")
    if link is not None:
        if any(
            value not in (None, False)
            for key, value in changes.items()
            if key != "schedule_payment"
        ):
            raise ToolInputError(
                "Link or unlink a schedule payment in its own call, with no other changes."
            )
        return await schedule_payment(conn, movement_id=movement_id, message_id=message_id, **link)
    # A payee named in the changes is created inside this group. If the correction itself
    # refuses, the payee and its audit row roll back with it.
    async with write_group(conn, actor="agent", message_id=message_id):
        mapped: dict[str, Any] = {}
        for key, value in changes.items():
            if value is None:
                continue
            if key == "category":
                mapped["category_id"] = await _resolve_category_id(conn, value)
            elif key == "account":
                mapped["account_id"] = await resolve_account_id(conn, value)
            elif key == "transfer_account":
                mapped["transfer_account_id"] = await resolve_account_id(conn, value)
            elif key == "amount_rupees":
                mapped["amount_paise"] = _rupees(value)
            elif key == "my_share_rupees":
                mapped["my_share_paise"] = _balance_rupees(value, "my_share_rupees")
            elif key == "shares":
                mapped["shares"] = [
                    {
                        # A person already on the split; never a new payee from a correction.
                        "payee_id": (
                            await _find_one(
                                conn,
                                "payees",
                                str(_required(share, "name", "a person's name")),
                                None,
                            )
                        )["id"],
                        "amount_paise": _rupees(share.get("amount_rupees"), "a person's share"),
                    }
                    for share in value
                ]
            elif key == "expected_date":
                mapped["expected_date"] = _date(value)
            elif key == "date":
                mapped["date"] = _date(value)
            elif key == "payee":
                name = str(value)
                if await _is_placeholder_payee(conn, name):
                    raise ToolInputError(
                        f"{name!r} is not a payee name; a generic word names nobody. Use the real "
                        "merchant or person, or change something else."
                    )
                mapped["payee_id"] = (await resolve_payee(conn, name))["id"]
            else:
                mapped[key] = value
        result = await movements_mod.correct_movement(
            conn,
            movement_id,
            changes=mapped,
            scope=scope,
            actor="agent",
            message_id=message_id,
        )
        summary = result["movement"]["description"]
        rule_text = (
            str(result["movement"].get("payee_name"))
            + " → "
            + str(result["movement"].get("category_name"))
        )
        undo_id = await _audited_undo_id(conn, result["undo_id"])
        return {
            "status": result["status"],
            "undo_id": undo_id,
            "summary": summary,
            "rule": rule_text if result.get("rule") else None,
            "rows_changed": result["rows_changed"],
            "movement": result["movement"],
            "card": _card(
                "correction",
                title="Corrected" if result["status"] == "corrected" else "Deleted",
                summary=summary,
                rows_changed=result["rows_changed"],
                rule=result.get("rule"),
                undo_id=undo_id,
            ),
        }


_NAME_COLUMNS = {"payees": "display_name"}


async def _find_one(
    conn: Connection, table: str, name: str | None, key: str | None
) -> dict[str, Any]:
    source = "v_accounts" if table == "accounts" else table
    if key:
        row = await conn.fetchrow(f"SELECT * FROM {quote_ident(source)} WHERE id = $1", key)
        if row:
            return row
    if not name:
        raise ToolInputError(f"{table[:-1]} needs a name or id")
    column = quote_ident(_NAME_COLUMNS.get(table, "name"))
    rows = await conn.fetch(
        f"SELECT * FROM {quote_ident(source)} WHERE lower({column}) = lower($1) "
        "ORDER BY created_at LIMIT 2",
        name,
    )
    if not rows:
        raise ToolInputError(f"No {table[:-1]} named {name!r}")
    if len(rows) > 1:
        raise ToolInputError(f"More than one {table[:-1]} is named {name!r}; use its ID")
    return rows[0]


async def update_setup_item(
    conn: Connection,
    *,
    entity: str,
    action: str,
    data: dict[str, Any],
    message_id: str | None,
) -> dict[str, Any]:
    """One discriminated setup write. The caller has already approved a lasting change."""
    if action not in {"add", "update", "archive"}:
        raise ToolInputError("action is add, update, or archive")

    if entity == "preference":
        return await change_preference(
            conn,
            action=action,
            preference_id=data.get("id"),
            text=data.get("text"),
            kind=data.get("kind"),
            subject=data.get("subject"),
            message_id=message_id,
        )

    if entity == "account":
        if action == "add":
            name = _required(data, "name", "an account name")
            kind = data.get("kind") or "bank"
            opening = data.get("opening_balance_rupees")
            # A card or a loan is a liability: the balance the user states is what is owed.
            opening_paise = (
                _stated_balance_paise(opening, kind, "opening_balance_rupees")
                if opening is not None
                else None
            )
            result = await accounts_mod.create_account(
                conn,
                kind=kind,
                name=name,
                institution=data.get("institution"),
                last4=data.get("last4"),
                opening_balance_paise=opening_paise,
                opening_balance_as_of=_date(data.get("as_of")),
                liquid=data.get("liquid"),
                credit_limit_paise=(
                    _rupees(data["credit_limit_rupees"])
                    if data.get("credit_limit_rupees") is not None
                    else None
                ),
                statement_day=data.get("statement_day"),
                due_day=data.get("due_day"),
                emi_rate_bps=(
                    _percent_to_bps(data["emi_rate_percent"])
                    if data.get("emi_rate_percent") is not None
                    else None
                ),
                emi_fee_paise=data.get("emi_fee_paise"),
                finance_rate_bps=(
                    _monthly_percent_to_annual_bps(data["finance_rate_percent"])
                    if data.get("finance_rate_percent") is not None
                    else None
                ),
                min_due_bps=(
                    _percent_to_bps(data["min_due_percent"])
                    if data.get("min_due_percent") is not None
                    else None
                ),
                min_due_floor_paise=data.get("min_due_floor_paise"),
                rate_bps=(
                    _percent_to_bps(data["rate_percent"])
                    if data.get("rate_percent") is not None
                    else None
                ),
                tenure_months=data.get("tenure_months"),
                actor="agent",
                message_id=message_id,
            )
            summary = f"Added account {name}"
        else:
            if data.get("opening_balance_rupees") is not None:
                raise ToolInputError(
                    "An existing account's balance is restated with entity=balance, "
                    "not an opening balance"
                )
            row = await _find_one(conn, "accounts", data.get("name"), data.get("id"))
            if data.get("kind") is not None and data["kind"] != row["kind"]:
                raise ToolInputError("An account's kind cannot change; add a new account instead")
            if action == "archive":
                result = await accounts_mod.archive_account(
                    conn, row["id"], actor="agent", message_id=message_id
                )
                summary = f"Archived account {row['name']}"
            else:
                result = await accounts_mod.update_account(
                    conn,
                    row["id"],
                    name=data.get("new_name"),
                    institution=data.get("institution"),
                    last4=data.get("last4"),
                    liquid=data.get("liquid"),
                    credit_limit_paise=(
                        _rupees(data["credit_limit_rupees"])
                        if data.get("credit_limit_rupees") is not None
                        else None
                    ),
                    statement_day=data.get("statement_day"),
                    due_day=data.get("due_day"),
                    emi_rate_bps=(
                        _percent_to_bps(data["emi_rate_percent"])
                        if data.get("emi_rate_percent") is not None
                        else None
                    ),
                    emi_fee_paise=data.get("emi_fee_paise"),
                    finance_rate_bps=(
                        _monthly_percent_to_annual_bps(data["finance_rate_percent"])
                        if data.get("finance_rate_percent") is not None
                        else None
                    ),
                    min_due_bps=(
                        _percent_to_bps(data["min_due_percent"])
                        if data.get("min_due_percent") is not None
                        else None
                    ),
                    min_due_floor_paise=data.get("min_due_floor_paise"),
                    rate_bps=(
                        _percent_to_bps(data["rate_percent"])
                        if data.get("rate_percent") is not None
                        else None
                    ),
                    tenure_months=data.get("tenure_months"),
                    active=data.get("active"),
                    actor="agent",
                    message_id=message_id,
                )
                summary = f"Updated account {row['name']}"
        return {
            "status": "saved",
            "undo_id": result["undo_id"],
            "summary": summary,
            "result": result,
            "card": _card(
                "setup", title="Setup saved", summary=summary, undo_id=result.get("undo_id")
            ),
        }

    if entity == "balance":
        account_id = await resolve_account_id(conn, data.get("account"))
        account = await accounts_mod.get_account(conn, account_id)
        # A card or a loan is a liability: "the balance is 5,000" means 5,000 owed, which the
        # ledger stores as -500000; "minus 500" means 500 in credit, the sign
        # `card_outstanding_paise` and the UI already use.
        paise = _stated_balance_paise(data.get("balance_rupees"), account["kind"])
        owing = account["kind"] in {"card", "loan"}
        result = await accounts_mod.set_statement_balance(
            conn,
            account_id,
            balance_paise=paise,
            as_of=_date(data.get("as_of")),
            actor="agent",
            message_id=message_id,
        )
        shown = money(paise)["text"]
        summary = f"Set {result['account']['name']} balance to {shown}"
        if owing and paise < 0:
            summary = f"Set {result['account']['name']} balance to {money(-paise)['text']} due"
        elif owing and paise > 0:
            summary = f"Set {result['account']['name']} balance to {shown} in credit"
        return {
            "status": "saved",
            "undo_id": result["undo_id"],
            "summary": summary,
            "result": result,
            "card": _card(
                "setup",
                title="Balance saved",
                summary=summary,
                undo_id=result.get("undo_id"),
            ),
        }

    if entity == "schedule":
        if action == "add":
            name = _required(data, "name", "a schedule name")
            rule = _required(data, "rule", "a schedule rule")
            result = await schedules_mod.create_schedule(
                conn,
                kind=data.get("kind") or "obligation",
                name=name,
                rule=rule,
                starts=_date(data.get("starts")) or ledger_today(),
                amount_paise=(
                    _rupees(data["amount_rupees"])
                    if data.get("amount_rupees") is not None
                    else None
                ),
                subtype=data.get("subtype"),
                account_id=(
                    await resolve_account_id(conn, data["account"]) if data.get("account") else None
                ),
                category_id=await _resolve_category_id(conn, data.get("category")),
                confirmed=bool(data.get("confirmed", True)),
                ends=_date(data.get("ends")),
                holiday_adjust=data.get("holiday_adjust") or "none",
                actor="agent",
                message_id=message_id,
            )
            summary = f"Added schedule {name}"
        else:
            row = await _find_one(conn, "schedules", data.get("name"), data.get("id"))
            if data.get("kind") is not None and data["kind"] != row["kind"]:
                raise ToolInputError("A schedule's kind cannot change; add a new schedule instead")
            if action == "archive":
                result = await schedules_mod.archive_schedule(
                    conn, row["id"], actor="agent", message_id=message_id
                )
                summary = f"Archived schedule {row['name']}"
            else:
                result = await schedules_mod.update_schedule(
                    conn,
                    row["id"],
                    name=data.get("new_name"),
                    amount_paise=(
                        _rupees(data["amount_rupees"])
                        if data.get("amount_rupees") is not None
                        else None
                    ),
                    rule=data.get("rule"),
                    subtype=data.get("subtype"),
                    account_id=(
                        await resolve_account_id(conn, data["account"])
                        if data.get("account")
                        else None
                    ),
                    category_id=await _resolve_category_id(conn, data.get("category")),
                    confirmed=data.get("confirmed"),
                    starts=_date(data.get("starts")),
                    ends=_date(data.get("ends")),
                    holiday_adjust=data.get("holiday_adjust"),
                    active=data.get("active"),
                    actor="agent",
                    message_id=message_id,
                )
                summary = f"Updated schedule {row['name']}"
        return {
            "status": "saved",
            "undo_id": result["undo_id"],
            "summary": summary,
            "result": result,
            "card": _card(
                "setup", title="Setup saved", summary=summary, undo_id=result.get("undo_id")
            ),
        }

    if entity == "goal":
        if action == "add":
            name = _required(data, "name", "a goal name")
            result = await goals_mod.create_goal(
                conn,
                name=name,
                target_paise=_rupees(data.get("target_rupees"), "target_rupees"),
                deadline=_date(data.get("deadline")),
                priority=int(data.get("priority") or 3),
                actor="agent",
                message_id=message_id,
            )
            summary = f"Added goal {name}"
        else:
            row = await _find_one(conn, "goals", data.get("name"), data.get("id"))
            if action == "archive":
                result = await goals_mod.archive_goal(
                    conn, row["id"], actor="agent", message_id=message_id
                )
                summary = f"Archived goal {row['name']}"
            else:
                result = await goals_mod.update_goal(
                    conn,
                    row["id"],
                    name=data.get("new_name"),
                    target_paise=(
                        _rupees(data["target_rupees"])
                        if data.get("target_rupees") is not None
                        else None
                    ),
                    deadline=_date(data.get("deadline")),
                    priority=data.get("priority"),
                    status=data.get("status"),
                    actor="agent",
                    message_id=message_id,
                )
                summary = f"Updated goal {row['name']}"
        return {
            "status": "saved",
            "undo_id": result["undo_id"],
            "summary": summary,
            "result": result,
            "card": _card(
                "setup", title="Setup saved", summary=summary, undo_id=result.get("undo_id")
            ),
        }

    if entity == "category":
        if action == "add":
            name = _required(data, "name", "a category name")
            result = await categories_mod.create_category(
                conn,
                name=name,
                reducible=bool(data.get("reducible", False)),
                actor="agent",
                message_id=message_id,
            )
            summary = f"Added category {name}"
        else:
            row = await _find_one(conn, "categories", data.get("name"), data.get("id"))
            result = (
                await categories_mod.archive_category(
                    conn, row["id"], actor="agent", message_id=message_id
                )
                if action == "archive"
                else await categories_mod.update_category(
                    conn,
                    row["id"],
                    name=data.get("new_name"),
                    reducible=data.get("reducible"),
                    actor="agent",
                    message_id=message_id,
                )
            )
            summary = f"{'Archived' if action == 'archive' else 'Updated'} category {row['name']}"
        return {
            "status": "saved",
            "undo_id": result["undo_id"],
            "summary": summary,
            "result": result,
            "card": _card(
                "setup", title="Setup saved", summary=summary, undo_id=result.get("undo_id")
            ),
        }

    if entity == "payee":
        if action == "add":
            name = _required(data, "name", "a payee name")
            result = await payees_mod.create_payee(
                conn,
                display_name=name,
                kind=data.get("kind") or "merchant",
                upi_id=data.get("upi_id"),
                default_category_id=await _resolve_category_id(conn, data.get("default_category")),
                create_person_account=bool(data.get("create_person_account", False)),
                actor="agent",
                message_id=message_id,
            )
            summary = f"Added payee {name}"
        else:
            row = await _find_one(conn, "payees", data.get("name"), data.get("id"))
            result = (
                await payees_mod.archive_payee(
                    conn, row["id"], actor="agent", message_id=message_id
                )
                if action == "archive"
                else await payees_mod.update_payee(
                    conn,
                    row["id"],
                    display_name=data.get("new_name"),
                    kind=data.get("kind"),
                    upi_id=data.get("upi_id"),
                    default_category_id=await _resolve_category_id(
                        conn, data.get("default_category")
                    ),
                    active=data.get("active"),
                    actor="agent",
                    message_id=message_id,
                )
            )
            summary = (
                f"{'Archived' if action == 'archive' else 'Updated'} payee {row['display_name']}"
            )
        return {
            "status": "saved",
            "undo_id": result["undo_id"],
            "summary": summary,
            "result": result,
            "card": _card(
                "setup", title="Setup saved", summary=summary, undo_id=result.get("undo_id")
            ),
        }

    if entity == "settings":
        floor = data.get("floor_rupees")
        floor_paise = _balance_rupees(floor, "floor_rupees") if floor is not None else None
        if floor_paise is not None and floor_paise < 0:
            raise ToolInputError("The floor cannot be negative")
        result = await settings_mod.update_settings(
            conn,
            floor_paise=floor_paise,
            base_currency=data.get("base_currency"),
            time_zone=data.get("time_zone"),
            default_horizon_days=data.get("default_horizon_days"),
            notification_time=data.get("notification_time"),
            weekly_briefing_dow=data.get("weekly_briefing_dow"),
            reminder_lead_days=data.get("reminder_lead_days"),
            display_name=data.get("display_name"),
            actor="agent",
            message_id=message_id,
        )
        summary = "Updated settings"
        if floor_paise is not None:
            summary = f"Set the floor to {money(floor_paise)['text']}"
        return {
            "status": "saved",
            "undo_id": result["undo_id"],
            "summary": summary,
            "result": result,
            "card": _card(
                "setup", title="Setup saved", summary=summary, undo_id=result.get("undo_id")
            ),
        }

    if entity == "scheduled_question":
        if action == "archive":
            row = await conn.fetchrow(
                "SELECT * FROM scheduled_questions "
                "WHERE id = $1 OR lower(prompt) = lower($2) LIMIT 1",
                data.get("id"),
                data.get("prompt"),
            )
            if row is None:
                raise ToolInputError("No such scheduled question")
            result = await questions_mod.archive_question(
                conn, row["id"], actor="agent", message_id=message_id
            )
            summary = "Archived the scheduled question"
        elif action == "update":
            row = await conn.fetchrow(
                "SELECT * FROM scheduled_questions "
                "WHERE id = $1 OR lower(prompt) = lower($2) LIMIT 1",
                data.get("id"),
                data.get("prompt"),
            )
            if row is None:
                raise ToolInputError("No such scheduled question")
            result = await questions_mod.update_question(
                conn,
                row["id"],
                prompt=data.get("prompt"),
                rule=data.get("rule"),
                active=data.get("active"),
                actor="agent",
                message_id=message_id,
            )
            summary = "Updated the scheduled question"
        else:
            try:
                result = await questions_mod.create_question(
                    conn,
                    prompt=_required(data, "prompt", "a scheduled question"),
                    rule=_required(data, "rule", "a scheduled question rule"),
                    actor="agent",
                    message_id=message_id,
                )
            except InvalidLedgerError as exc:
                raise ToolInputError(exc.message) from exc
            summary = "Added the scheduled question"
        return {
            "status": "saved",
            "undo_id": result["undo_id"],
            "summary": summary,
            "card": _card(
                "setup", title="Setup saved", summary=summary, undo_id=result.get("undo_id")
            ),
        }

    if entity == "baseline":
        category_id = await _resolve_category_id(conn, data.get("category"))
        if category_id is None:
            raise ToolInputError("a baseline names a category")
        amount = _rupees(data.get("amount_per_day_rupees"), "amount_per_day_rupees")
        async with write_group(conn, actor="agent", message_id=message_id) as group:
            before = await conn.fetchrow(
                "SELECT * FROM baselines WHERE category_id = $1", category_id
            )
            after = await conn.fetchrow_required(
                """
                INSERT INTO baselines (category_id, amount_per_day_paise, source, window_days)
                VALUES ($1, $2, 'estimated', 30)
                ON CONFLICT (category_id) DO UPDATE
                    SET amount_per_day_paise = EXCLUDED.amount_per_day_paise,
                        source = 'estimated', updated_at = now()
                RETURNING *
                """,
                category_id,
                amount,
            )
            if before is None:
                group.record_created("baselines", after)
            else:
                group.record_updated("baselines", after["id"], before, after)
        summary = f"Estimated {format_paise(amount)} a day for {data.get('category')}"
        return {
            "status": "saved",
            "undo_id": group.group_id,
            "summary": summary,
            "card": _card(
                "setup", title="Baseline estimated", summary=summary, undo_id=group.group_id
            ),
        }

    raise ToolInputError(f"unknown setup entity {entity!r}")


async def schedule_payment(
    conn: Connection,
    *,
    schedule: str,
    due_date: date,
    movement_id: str,
    action: str = "link",
    amount_rupees: Any = None,
    message_id: str | None = None,
) -> dict[str, Any]:
    """Link existing money to one expected occurrence; never log or infer a payment here."""
    row = await conn.fetchrow("SELECT * FROM schedules WHERE id = $1", schedule)
    if row is None:
        matches = await conn.fetch(
            "SELECT * FROM schedules WHERE lower(name) = lower($1) LIMIT 2", schedule
        )
        if len(matches) != 1:
            raise ToolInputError("Use a unique schedule ID; that name is missing or ambiguous")
        row = matches[0]
    arguments = {
        "schedule_id": row["id"],
        "due_date": due_date,
        "movement_id": movement_id,
        "actor": "agent",
        "message_id": message_id,
    }
    if action == "link":
        amount = _rupees(amount_rupees, "amount_rupees") if amount_rupees is not None else None
        result = await schedule_payments.link_payment(conn, **arguments, amount_paise=amount)
    elif action == "unlink":
        result = await schedule_payments.unlink_payment(conn, **arguments)
    else:
        raise ToolInputError("action must be link or unlink")
    occurrence = await schedules_mod.get_occurrence(conn, row["id"], due_date)
    occurrence.pop("outside_text", None)
    summary = (
        f"{result['status'].replace('_', ' ').capitalize()}: {occurrence['name']} · {due_date}"
    )
    return result | {
        "occurrence": occurrence,
        "card": _card(
            "setup", title="Schedule payment", summary=summary, undo_id=result.get("undo_id")
        ),
    }


MAX_PREFERENCE_BODY = 2000
PREFERENCE_KINDS = frozenset({"preference", "fact", "rule"})


async def _remember(
    conn: Connection,
    *,
    text: str | None,
    message_id: str | None,
    kind: str | None,
    subject: str | None,
) -> dict[str, Any]:
    """Save a memory, or reuse the active one that already says it."""
    if not text or not text.strip():
        raise ToolInputError("what should I remember?")
    text = text.strip()
    subject = " ".join(subject.lower().split()) if subject else None
    if subject:
        async with write_group(conn, actor="agent", message_id=message_id) as group:
            await conn.execute(
                "SELECT pg_advisory_xact_lock(hashtext($1))",
                (kind or "preference") + ":" + subject,
            )
            existing_subject = await conn.fetchrow(
                "SELECT * FROM preferences WHERE active AND kind = $1 AND subject = $2 FOR UPDATE",
                kind or "preference",
                subject,
            )
            if existing_subject:
                if existing_subject["body"] == text:
                    return {
                        "status": "remembered",
                        "id": existing_subject["id"],
                        "undo_id": None,
                        "text": text,
                        "kind": existing_subject["kind"],
                        "card": _card("preference", title="Remembered", text=text),
                    }
                row = await conn.fetchrow_required(
                    "UPDATE preferences SET body = $1, updated_at = now() "
                    "WHERE id = $2 RETURNING *",
                    text,
                    existing_subject["id"],
                )
                group.record_updated("preferences", row["id"], existing_subject, row)
            else:
                row = await conn.fetchrow_required(
                    "INSERT INTO preferences "
                    "(body, created_by, source_message_id, kind, subject) "
                    "VALUES ($1, 'agent', $2, $3, $4) RETURNING *",
                    text,
                    message_id,
                    kind or "preference",
                    subject,
                )
                group.record_created("preferences", row)
        return {
            "status": "remembered",
            "id": row["id"],
            "undo_id": group.group_id,
            "text": row["body"],
            "kind": row["kind"],
            "card": _card(
                "preference", title="Remembered", text=row["body"], undo_id=group.group_id
            ),
        }
    existing = await conn.fetchrow(
        """
        SELECT * FROM preferences
        WHERE active AND lower(body) = lower($1)
        ORDER BY created_at LIMIT 1
        """,
        text,
    )
    if existing:
        if kind is not None and existing["kind"] != kind:
            async with write_group(conn, actor="agent", message_id=message_id) as group:
                after = await conn.fetchrow_required(
                    "UPDATE preferences SET kind = $1, updated_at = now() "
                    "WHERE id = $2 RETURNING *",
                    kind,
                    existing["id"],
                )
                group.record_updated("preferences", existing["id"], existing, after)
            return {
                "status": "remembered",
                "id": existing["id"],
                "undo_id": group.group_id,
                "text": existing["body"],
                "kind": after["kind"],
                "card": _card(
                    "preference",
                    title="Reclassified",
                    text=existing["body"],
                    undo_id=group.group_id,
                ),
            }
        return {
            "status": "remembered",
            "id": existing["id"],
            "undo_id": None,
            "text": existing["body"],
            "kind": existing["kind"],
            "card": _card("preference", title="Remembered", text=existing["body"]),
        }
    async with write_group(conn, actor="agent", message_id=message_id) as group:
        row = await conn.fetchrow_required(
            """
            INSERT INTO preferences (body, created_by, source_message_id, kind)
            VALUES ($1, 'agent', $2, $3) RETURNING *
            """,
            text,
            message_id,
            kind or "preference",
        )
        group.record_created("preferences", row)
    return {
        "status": "remembered",
        "id": row["id"],
        "undo_id": group.group_id,
        "text": row["body"],
        "kind": row["kind"],
        "card": _card(
            "preference",
            title="Remembered",
            text=row["body"],
            undo_id=group.group_id,
        ),
    }


async def edit_preference(
    conn: Connection,
    preference_id: str,
    *,
    actor: Literal["user", "agent"],
    message_id: str | None = None,
    body: str | None = None,
    kind: str | None = None,
    active: bool | None = None,
) -> tuple[dict[str, Any], str]:
    """The one place a saved preference changes: its text, kind, or active flag.

    Fields left None stay as they were; created_by and the source message never change. Returns
    the new row and the audit group's undo ID.
    """
    text = body.strip() if body is not None else None
    if body is not None and not text:
        raise InvalidLedgerError("A saved preference cannot be empty.")
    if text is not None and len(text) > MAX_PREFERENCE_BODY:
        raise InvalidLedgerError(
            f"A saved preference must be at most {MAX_PREFERENCE_BODY} characters."
        )
    if kind is not None and kind not in PREFERENCE_KINDS:
        raise InvalidLedgerError("kind must be preference, fact or rule")
    row = await conn.fetchrow("SELECT * FROM preferences WHERE id = $1", preference_id)
    if row is None:
        raise NotFoundLedgerError("That preference does not exist.")
    async with write_group(conn, actor=actor, message_id=message_id) as group:
        after = await conn.fetchrow(
            """
            UPDATE preferences
            SET body = coalesce($1, body), kind = coalesce($2, kind),
                active = coalesce($3, active), updated_at = now()
            WHERE id = $4 RETURNING *
            """,
            text,
            kind,
            active,
            preference_id,
        )
        if after is None:
            # Settings can delete a preference for good while this edit runs.
            raise NotFoundLedgerError("That preference does not exist.")
        group.record_updated("preferences", preference_id, row, after)
    return dict(after), group.group_id


async def change_preference(
    conn: Connection,
    *,
    action: str,
    preference_id: str | None = None,
    text: str | None = None,
    kind: str | None = None,
    subject: str | None = None,
    message_id: str | None = None,
) -> dict[str, Any]:
    """The agent's memory write: add a memory, edit one, or archive one."""
    if action == "add":
        if kind is not None and kind not in PREFERENCE_KINDS:
            raise ToolInputError("kind must be preference, fact or rule")
        return await _remember(conn, text=text, message_id=message_id, kind=kind, subject=subject)
    if action == "update":
        if not preference_id or (text is None and kind is None):
            raise ToolInputError("update needs the memory id and its new text or kind")
        after, undo_id = await edit_preference(
            conn, preference_id, actor="agent", message_id=message_id, body=text, kind=kind
        )
        title, status = ("Updated" if text is not None else "Reclassified"), "updated"
    elif action == "archive":
        row = None
        if preference_id:
            row = await conn.fetchrow("SELECT * FROM preferences WHERE id = $1", preference_id)
        if row is None and text:
            row = await conn.fetchrow(
                """
                SELECT * FROM preferences
                WHERE active AND lower(body) = lower($1)
                ORDER BY created_at LIMIT 1
                """,
                text.strip(),
            )
        if row is None:
            active = await conn.fetch("SELECT id, body FROM preferences WHERE active")
            listed = "; ".join(f"{r['id']}: {r['body']}" for r in active) or "none"
            raise ToolInputError(f"No preference matched. Active preferences: {listed}")
        after, undo_id = await edit_preference(
            conn, str(row["id"]), actor="agent", message_id=message_id, active=False
        )
        title, status = "Forgotten", "forgotten"
    else:
        raise ToolInputError("action is add, update or archive")
    return {
        "status": status,
        "id": after["id"],
        "undo_id": undo_id,
        "text": after["body"],
        "kind": after["kind"],
        "card": _card("preference", title=title, text=after["body"], undo_id=undo_id),
    }


async def undo(
    conn: Connection,
    *,
    undo_id: str | None,
    conversation_id: str | None,
    message_id: str | None,
) -> dict[str, Any]:
    if undo_id:
        try:
            result = await undo_group(conn, undo_id, actor="agent", message_id=message_id)
        except LedgerError as exc:
            # Only a broken caller rule is a retryable input error. A CommitOutcomeUnknownError
            # or a dropped connection must reach the caller unchanged: retrying an ambiguous
            # undo (with no id) would undo the *next* write.
            raise ToolInputError(str(exc)) from exc
    elif conversation_id:
        row = await conn.fetchrow(
            """
            SELECT u.id
            FROM undo_log u
            JOIN messages m ON m.id = u.message_id
            WHERE m.conversation_id = $1 AND u.undone_at IS NULL
            ORDER BY u.created_at DESC, u.id DESC
            LIMIT 1
            """,
            conversation_id,
        )
        if row is None:
            # The tool promises "the last write in this conversation". Never fall back to
            # undo_latest across every conversation: that would undo a stranger's write.
            raise ToolInputError("Nothing to undo in this conversation")
        result = await undo_group(conn, str(row["id"]), actor="agent", message_id=message_id)
    else:
        result = await undo_latest(conn, actor="agent", message_id=message_id)
    return {
        **result,
        "card": _card(
            "undo",
            title="Undone",
            summary=result.get("summary"),
            undo_undo_id=result.get("undo_undo_id"),
        ),
    }


async def delete_preference_for_good(conn: Connection, preference_id: str) -> dict[str, Any]:
    """Settings-only delete: blank the body in every undo copy, then delete the row."""
    row = await conn.fetchrow("SELECT * FROM preferences WHERE id = $1", preference_id)
    if row is None:
        raise ToolInputError("No such preference")
    touching = [{"table": "preferences", "key": preference_id}]
    async with conn.transaction():
        # A summary such as "Remembered: <body>" quotes the body, so it goes too.
        for group in await conn.fetch(
            "SELECT id, summary, snapshot FROM undo_log WHERE snapshot @> $1::jsonb", touching
        ):
            summary = str(group["summary"])
            for entry in group["snapshot"]:
                if entry["table"] != "preferences" or entry["key"] != preference_id:
                    continue
                for side in ("before", "after"):
                    body = str((entry[side] or {}).get("body") or "")
                    if body:
                        summary = summary.replace(body, "a deleted memory")
            await conn.execute(
                "UPDATE undo_log SET summary = $2 WHERE id = $1", group["id"], summary
            )
        await conn.execute(
            """
            UPDATE undo_log SET snapshot = (
                SELECT jsonb_agg(
                    CASE WHEN e ->> 'table' = 'preferences' AND e ->> 'key' = $1
                         THEN jsonb_set(
                                  jsonb_set(e, '{before}', CASE WHEN e -> 'before' ? 'body'
                                      THEN jsonb_set(e -> 'before', '{body}', '""')
                                      ELSE e -> 'before' END),
                                  '{after}', CASE WHEN e -> 'after' ? 'body'
                                      THEN jsonb_set(e -> 'after', '{body}', '""')
                                      ELSE e -> 'after' END)
                         ELSE e END ORDER BY ord)
                FROM jsonb_array_elements(snapshot) WITH ORDINALITY AS t(e, ord))
            WHERE snapshot @> jsonb_build_array(
                      jsonb_build_object('table', 'preferences', 'key', $1::text))
            """,
            preference_id,
        )
        await conn.execute("DELETE FROM preferences WHERE id = $1", preference_id)
        await conn.execute(
            "INSERT INTO undo_log (actor, summary, snapshot) VALUES ('user', $1, $2)",
            "Deleted a memory",
            [
                {
                    "table": "preferences",
                    "key": preference_id,
                    "before": {"id": preference_id, "body": ""},
                    "after": None,
                }
            ],
        )
    return {"status": "deleted", "id": preference_id}


__all__ = [
    "MAX_PREFERENCE_BODY",
    "ToolInputError",
    "change_preference",
    "correct_movement",
    "delete_preference_for_good",
    "edit_preference",
    "record_movement",
    "record_movements",
    "resolve_account_id",
    "resolve_payee",
    "schedule_payment",
    "undo",
    "update_setup_item",
]

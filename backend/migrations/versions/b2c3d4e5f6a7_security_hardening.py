"""security hardening: add revoked_tokens and missing evaluation columns

Revision ID: b2c3d4e5f6a7
Revises: a1b2c3d4e5f6
Create Date: 2026-12-05 20:25:00.000000
"""
from alembic import op
import sqlalchemy as sa

revision = 'b2c3d4e5f6a7'
down_revision = 'a1b2c3d4e5f6'
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing = set(inspector.get_table_names())

    if 'revoked_tokens' not in existing:
        op.create_table(
            'revoked_tokens',
            sa.Column('id', sa.Integer(), nullable=False),
            sa.Column('jti', sa.String(length=64), nullable=False),
            sa.Column('token_type', sa.String(length=16), nullable=False),
            sa.Column('user_id', sa.Integer(), nullable=True),
            sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
            sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(['user_id'], ['users.id']),
            sa.PrimaryKeyConstraint('id'),
            sa.UniqueConstraint('jti'),
        )
        op.create_index(op.f('ix_revoked_tokens_jti'), 'revoked_tokens', ['jti'], unique=True)
        op.create_index(op.f('ix_revoked_tokens_user_id'), 'revoked_tokens', ['user_id'], unique=False)

    if 'evaluations' in existing:
        eval_cols = {c['name'] for c in inspector.get_columns('evaluations')}
        with op.batch_alter_table('evaluations', schema=None) as batch_op:
            if 'expected_time_complexity' not in eval_cols:
                batch_op.add_column(sa.Column('expected_time_complexity', sa.String(length=50), nullable=True))
            if 'expected_space_complexity' not in eval_cols:
                batch_op.add_column(sa.Column('expected_space_complexity', sa.String(length=50), nullable=True))
            if 'is_optimal' not in eval_cols:
                batch_op.add_column(sa.Column('is_optimal', sa.Boolean(), nullable=True))
            if 'ai_thought' not in eval_cols:
                batch_op.add_column(sa.Column('ai_thought', sa.Text(), nullable=True))
            if 'expected_solution' not in eval_cols:
                batch_op.add_column(sa.Column('expected_solution', sa.Text(), nullable=True))


def downgrade():
    op.drop_index(op.f('ix_revoked_tokens_user_id'), table_name='revoked_tokens')
    op.drop_index(op.f('ix_revoked_tokens_jti'), table_name='revoked_tokens')
    op.drop_table('revoked_tokens')

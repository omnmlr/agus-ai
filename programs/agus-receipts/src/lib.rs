use anchor_lang::prelude::*;

declare_id!("77G4CozaFaWCkbsXdKJon4W7VKae4JrYFrvafoPvhSyV");

#[program]
pub mod agus_receipts {
    use super::*;

    pub fn initialize_campaign(
        ctx: Context<InitializeCampaign>,
        campaign_id: [u8; 32],
        requirements_digest: [u8; 32],
        funding_digest: [u8; 32],
        mint: Pubkey,
        budget: u64,
        max_reward: u64,
    ) -> Result<()> {
        require!(
            campaign_id != [0; 32] && requirements_digest != [0; 32] && funding_digest != [0; 32],
            ReceiptError::InvalidDigest
        );
        require!(
            max_reward > 0 && max_reward <= budget,
            ReceiptError::InvalidReward
        );
        require!(mint != Pubkey::default(), ReceiptError::InvalidIdentity);
        ctx.accounts.campaign.set_inner(Campaign {
            authority: ctx.accounts.authority.key(),
            verifier: ctx.accounts.verifier.key(),
            campaign_id,
            requirements_digest,
            funding_digest,
            mint,
            budget,
            max_reward,
            committed: 0,
            closed: false,
            bump: ctx.bumps.campaign,
        });
        Ok(())
    }

    pub fn register_receipt(
        ctx: Context<RegisterReceipt>,
        assignment_id: [u8; 32],
        apk_digest: [u8; 32],
        evidence_digest: [u8; 32],
        payout_wallet: Pubkey,
        reward: u64,
    ) -> Result<()> {
        let campaign = &mut ctx.accounts.campaign;
        require!(!campaign.closed, ReceiptError::CampaignClosed);
        require!(
            assignment_id != [0; 32] && apk_digest != [0; 32] && evidence_digest != [0; 32],
            ReceiptError::InvalidDigest
        );
        require!(
            payout_wallet != Pubkey::default(),
            ReceiptError::InvalidIdentity
        );
        require!(
            reward > 0 && reward <= campaign.max_reward,
            ReceiptError::InvalidReward
        );
        let committed = campaign
            .committed
            .checked_add(reward)
            .ok_or(ReceiptError::BudgetExceeded)?;
        require!(committed <= campaign.budget, ReceiptError::BudgetExceeded);

        let verifier = ctx.accounts.verifier.key();
        let campaign_key = campaign.key();
        ctx.accounts.receipt.set_inner(ExecutionReceipt {
            campaign: campaign_key,
            verifier,
            assignment_id,
            apk_digest,
            evidence_digest,
            payout_wallet,
            reward,
            status: ReceiptStatus::SettlementEligible,
        });
        ctx.accounts.evidence.set_inner(EvidenceClaim {
            receipt: ctx.accounts.receipt.key(),
        });
        campaign.committed = committed;
        Ok(())
    }

    pub fn close_campaign(ctx: Context<CloseCampaign>) -> Result<()> {
        ctx.accounts.campaign.closed = true;
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(campaign_id: [u8; 32])]
pub struct InitializeCampaign<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    /// The designated verifier acknowledges the role. A single key may fill both roles.
    pub verifier: Signer<'info>,
    #[account(
        init, payer = authority, space = 8 + Campaign::INIT_SPACE,
        seeds = [b"campaign", authority.key().as_ref(), campaign_id.as_ref()], bump
    )]
    pub campaign: Account<'info, Campaign>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(assignment_id: [u8; 32], apk_digest: [u8; 32], evidence_digest: [u8; 32])]
pub struct RegisterReceipt<'info> {
    #[account(mut)]
    pub verifier: Signer<'info>,
    #[account(
        mut, has_one = verifier,
        seeds = [b"campaign", campaign.authority.as_ref(), campaign.campaign_id.as_ref()],
        bump = campaign.bump
    )]
    pub campaign: Account<'info, Campaign>,
    #[account(
        init, payer = verifier, space = 8 + ExecutionReceipt::INIT_SPACE,
        seeds = [b"receipt", campaign.key().as_ref(), assignment_id.as_ref()], bump
    )]
    pub receipt: Account<'info, ExecutionReceipt>,
    #[account(
        init, payer = verifier, space = 8 + EvidenceClaim::INIT_SPACE,
        seeds = [b"evidence", campaign.key().as_ref(), evidence_digest.as_ref()], bump
    )]
    pub evidence: Account<'info, EvidenceClaim>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CloseCampaign<'info> {
    pub authority: Signer<'info>,
    #[account(
        mut, has_one = authority,
        seeds = [b"campaign", authority.key().as_ref(), campaign.campaign_id.as_ref()],
        bump = campaign.bump
    )]
    pub campaign: Account<'info, Campaign>,
}

#[account]
#[derive(InitSpace)]
pub struct Campaign {
    pub authority: Pubkey,
    pub verifier: Pubkey,
    pub campaign_id: [u8; 32],
    pub requirements_digest: [u8; 32],
    pub funding_digest: [u8; 32],
    pub mint: Pubkey,
    pub budget: u64,
    pub max_reward: u64,
    pub committed: u64,
    pub closed: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct ExecutionReceipt {
    pub campaign: Pubkey,
    pub verifier: Pubkey,
    pub assignment_id: [u8; 32],
    pub apk_digest: [u8; 32],
    pub evidence_digest: [u8; 32],
    pub payout_wallet: Pubkey,
    pub reward: u64,
    pub status: ReceiptStatus,
}

#[account]
#[derive(InitSpace)]
pub struct EvidenceClaim {
    pub receipt: Pubkey,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub enum ReceiptStatus {
    SettlementEligible,
}

#[error_code]
pub enum ReceiptError {
    #[msg("A commitment digest is missing")]
    InvalidDigest,
    #[msg("Reward is zero or exceeds committed per-assignment terms")]
    InvalidReward,
    #[msg("Campaign commitments exceed its budget")]
    BudgetExceeded,
    #[msg("A public key is missing")]
    InvalidIdentity,
    #[msg("The campaign is closed")]
    CampaignClosed,
}

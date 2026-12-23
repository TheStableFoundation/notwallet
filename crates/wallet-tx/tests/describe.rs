use {
    smbcloud_wallet_tx::{
        describe::{describe, Action, DescribeError},
        programs::{create_associated_token_account, transfer_checked, TOKEN},
        Address,
    },
    solana_hash::Hash,
    solana_instruction::{AccountMeta, Instruction},
    solana_message::{legacy::Message, VersionedMessage},
    solana_system_interface::instruction,
};

const USER: Address = Address::new_from_array([1; 32]);
const OTHER: Address = Address::new_from_array([2; 32]);
const MINT: Address = Address::new_from_array([3; 32]);

fn message(instructions: &[Instruction]) -> VersionedMessage {
    VersionedMessage::Legacy(Message::new_with_blockhash(
        instructions,
        Some(&USER),
        &Hash::default(),
    ))
}

#[test]
fn spells_out_transfers() {
    let description = describe(
        &message(&[
            instruction::transfer(&USER, &OTHER, 5),
            create_associated_token_account(&USER, &OTHER, &MINT, &TOKEN),
            transfer_checked(&TOKEN, &OTHER, &MINT, &OTHER, &USER, 7, 6),
        ]),
        &USER,
    )
    .unwrap();
    assert_eq!(description.actions.len(), 3);
    assert_eq!(
        description.actions[0],
        Action::Sol {
            to: OTHER.to_string(),
            amount: 5
        }
    );
}

#[test]
fn refuses_what_it_cannot_explain() {
    let unknown = |instruction: Instruction| {
        let transfer = instruction::transfer(&USER, &OTHER, 5);
        describe(&message(&[transfer, instruction]), &USER)
    };
    // Approve, SetAuthority and unchecked Transfer.
    for tag in [4, 6, 3] {
        let token = Instruction {
            program_id: TOKEN,
            accounts: vec![AccountMeta::new(USER, true)],
            data: vec![tag],
        };
        assert_eq!(unknown(token), Err(DescribeError::Unknown));
    }
    assert_eq!(
        unknown(instruction::assign(&USER, &OTHER)),
        Err(DescribeError::Unknown)
    );
    assert_eq!(
        unknown(instruction::transfer(&OTHER, &USER, 1)),
        Err(DescribeError::Signers)
    );
    assert_eq!(describe(&message(&[]), &USER), Err(DescribeError::Unknown));
}

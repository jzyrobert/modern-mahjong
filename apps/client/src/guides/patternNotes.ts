/** Short explanations for readers who are new to the game. */
export const patternNotes: Record<string, string> = {
  自摸: 'Draw the winning tile yourself.',
  門前清: 'Claim no sets. A concealed gang is allowed. You can win by self-draw or on a discard.',
  槓上開花: 'Win on the replacement tile you draw immediately after declaring a gang (kong).',
  槓上槓:
    'Declare at least two gangs in a row without discarding. Win on the final replacement tile.',
  海底撈月:
    'Win on the last live draw or a discard after it. Kong replacements and robbing a kong are excluded.',
  搶槓: 'Win on the fourth tile an opponent adds to a peng to promote it to a gang.',
  平和: 'Make four runs. Your pair can be a suited tile or a wind worth no faan at your seat this round.',
  混一色: 'Combine tiles from one suit with winds or dragons.',
  清一色: 'Use a single suit without honors. Nine gates replaces this bonus.',
  九蓮寶燈: 'Keep 1112345678999 concealed in one suit, plus any extra tile of that suit.',
  混么九: 'Mix honors and terminals (1s or 9s). Every tile must belong to one of these groups.',
  全帶么:
    'Include at least one terminal or honor in every set and in the pair. Any runs must be 1–2–3 or 7–8–9. If every tile is a terminal or honor, the more specific pattern replaces this one.',
  清么九: 'Use only 1s and 9s.',
  字一色: 'Use only winds and dragons.',
  無字: 'Use suited tiles throughout, including any sets on the table.',
  三元牌:
    'Score 1 faan for each triplet or gang of red, green or white dragons. Each also counts alongside small or big three dragons.',
  小三元:
    'Make triplets of two dragons and a pair of the third. The triplets add 1 faan each, for 7 before any cap.',
  大三元:
    'Make a triplet of every dragon. Their three individual bonuses bring the total to 11 faan before any cap.',
  圈風: 'Make a triplet of the round wind. It can also score as your seat wind.',
  門風: 'Make a triplet of your own seat wind. If it matches the round wind, the two bonuses add up to 2 faan.',
  小四喜:
    'Make triplets of three winds and a pair of the fourth. Matching seat and round triplets still score.',
  大四喜:
    'Make triplets of all four winds and any pair. The seat and round winds each add 1 faan before the cap.',
  對對和:
    'Make four triplets or gangs and a pair. Mixed terminals and honors, all terminals, all honors, four gangs and all concealed triplets each replace this bonus.',
  七對子:
    'Keep seven different pairs concealed. This is an alternative to the usual four sets and a pair.',
  十三幺:
    'Collect a 1 and a 9 in each suit, all four winds and all three dragons. Make a pair with one extra copy of any of those tiles.',
  四暗刻:
    'Make four concealed triplets or concealed gangs and a pair. If you win on a discard, that tile must complete your pair.',
  三暗刻:
    'Make exactly three concealed triplets or concealed gangs. A triplet you finish with a discard counts as open.',
  一條龍: 'Complete three runs in the same suit covering 1–2–3, 4–5–6 and 7–8–9.',
  全求人:
    'Claim all four sets and complete your pair on a discard. A promoted gang counts as open. A concealed gang rules this pattern out.',
  四槓子: 'Make four gangs and a pair. Concealed, open and promoted gangs all count.',
  天糊: 'As dealer, win with your original 14 tiles before the first discard or declared set.',
  地糊: 'Win on the dealer’s very first discard before anyone has declared a set.',
  人糊: 'From a non-dealer seat, win on your first draw before your first discard and before anyone declares a set.',
};

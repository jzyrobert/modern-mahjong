import { useState } from 'react';
import { View } from 'react-native';
import { FAMILIES, type Face } from '../learn/faces';
import { ReferenceDetailModal } from '../learn/ReferenceDetailModal';
import { ALL_REFERENCE_FACES, ReferenceFamilyGrid } from '../learn/ReferenceGuide';

/**
 * 136-tile reference grouped by family in `FAMILIES` order (Characters,
 * Dots, Bamboo, Winds, Dragons). Each group lists the unique faces at a
 * compact 32×44 footprint (44×44+ tap target) with rank digits or English
 * honor names underneath. Tapping any tile opens the 144×200 detail view.
 *
 * Used inside the bottom-sheet reference modal opened from the match
 * `TopBar` in the glass HUD theme.
 */
export function TileReference() {
  const [selectedFace, setSelectedFace] = useState<Face | null>(null);

  return (
    <View style={{ gap: 14 }}>
      {FAMILIES.map((family) => (
        <ReferenceFamilyGrid
          key={family.id}
          family={family}
          theme="glass"
          tileWidth={32}
          tileHeight={44}
          gap={10}
          onSelectFace={setSelectedFace}
        />
      ))}
      <ReferenceDetailModal
        face={selectedFace}
        faces={ALL_REFERENCE_FACES}
        onSelectFace={setSelectedFace}
        onClose={() => setSelectedFace(null)}
        theme="glass"
      />
    </View>
  );
}

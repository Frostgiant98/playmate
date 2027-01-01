export interface PhaserGameOptions {
  parent: HTMLElement;
  width: number;
  height: number;
  scene: Phaser.Types.Scenes.SceneType;
  backgroundColor?: string;
}

export interface ManagedPhaserGame {
  game: Phaser.Game;
  destroy: () => void;
}

export async function createManagedPhaserGame(
  options: PhaserGameOptions,
): Promise<ManagedPhaserGame> {
  const PhaserModule = await import('phaser');
  const Phaser = PhaserModule.default;

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: options.parent,
    width: options.width,
    height: options.height,
    transparent: false,
    backgroundColor: options.backgroundColor ?? '#171a23',
    scale: {
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      width: options.width,
      height: options.height,
    },
    render: {
      antialias: true,
      roundPixels: true,
    },
    scene: options.scene,
  });

  return {
    game,
    destroy: () => {
      game.destroy(true);
      options.parent.replaceChildren();
    },
  };
}

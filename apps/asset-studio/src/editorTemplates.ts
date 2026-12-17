import worldTemplates from '../../../configs/worlds/ktt-404-templates.json' with { type: 'json' };

const templates = structuredClone(worldTemplates);
const wardrobe = templates['studio-s'].rooms.find((room) => room.key === 'main')!.objects.find((object) => object.assetId === 'proc:wood-wardrobe')!;
wardrobe.position[0] = 0.7;
const studioChair = templates['studio-s'].rooms.find((room) => room.key === 'main')!.objects.find((object) => object.assetId === 'furniture.kenney-furniture.chair')!;
studioChair.position[2] = 2.75;
const cabinet = templates['one-bed'].rooms.find((room) => room.key === 'living')!.objects.find((object) => object.assetId === 'furniture.kenney-furniture.kitchen-cabinet')!;
cabinet.position[0] = 2;
cabinet.position[2] = 1.5;

export const editorTemplates = templates;

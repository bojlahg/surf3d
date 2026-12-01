import type { ConstructionGraph, Vec2 } from '../core/model.ts';
import { sub } from '../core/vector.ts';
import { BinaryWriter } from './binary-writer.ts';
import { exportSurfaces, exportUvAtlas, meshComponents, vertexNormals } from './mesh-data.ts';

const encoder = new TextEncoder();
const version = 7400;
const recordSize = 13;
// FBX 7.4 readers expect the file ID and its matching creation time.
const creationTime = '1970-01-01 10:00:00:000';
const fileId = Uint8Array.of(0x28, 0xb3, 0x2a, 0xeb, 0xb6, 0x24, 0xcc, 0xc2, 0xbf, 0xc8, 0xb0, 0x2a, 0xa9, 0x2b, 0xfc, 0xf1);
const footerStart = Uint8Array.of(0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e);
const footerEnd = Uint8Array.of(0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b);

type Property = string | number | bigint | { double: number } | Uint8Array | Float64Array | Int32Array;
interface Node { name: string; props: readonly Property[]; children: readonly Node[] }

const node = (name: string, props: readonly Property[] = [], children: readonly Node[] = []): Node => ({ name, props, children });
const double = (value: number) => ({ double: value });
const setting = (name: string, kind: string, ...values: Property[]) => node('P', [name, kind, '', '', ...values]);

function writeProperty(writer: BinaryWriter, property: Property) {
  if (typeof property === 'string') {
    const bytes = encoder.encode(property);
    writer.u8('S'.charCodeAt(0));
    writer.u32(bytes.length);
    writer.bytes(bytes);
  } else if (typeof property === 'number') {
    writer.u8('I'.charCodeAt(0));
    writer.i32(property);
  } else if (typeof property === 'bigint') {
    writer.u8('L'.charCodeAt(0));
    writer.i64(property);
  } else if (property instanceof Uint8Array) {
    writer.u8('R'.charCodeAt(0));
    writer.u32(property.length);
    writer.bytes(property);
  } else if (property instanceof Float64Array || property instanceof Int32Array) {
    const isDouble = property instanceof Float64Array;
    writer.u8((isDouble ? 'd' : 'i').charCodeAt(0));
    writer.u32(property.length);
    writer.u32(0); // Uncompressed array.
    writer.u32(property.byteLength);
    if (isDouble) for (const value of property) writer.f64(value);
    else for (const value of property) writer.i32(value);
  } else {
    writer.u8('D'.charCodeAt(0));
    writer.f64(property.double);
  }
}

function writeNode(writer: BinaryWriter, item: Node) {
  const name = encoder.encode(item.name);
  const header = writer.reserve(recordSize - 1);
  writer.u8(name.length);
  writer.bytes(name);
  const properties = writer.size;
  for (const property of item.props) writeProperty(writer, property);
  writer.setU32(header + 4, item.props.length);
  writer.setU32(header + 8, writer.size - properties);
  for (const child of item.children) writeNode(writer, child);
  if (item.children.length) writer.reserve(recordSize);
  if (writer.size > 0xffffffff) throw new Error('This mesh exceeds the FBX 7.4 file size limit.');
  writer.setU32(header, writer.size);
}

function uvLayer(corners: readonly Vec2[]) {
  const direct: number[] = [];
  const lookup = new Map<string, number>();
  const indices = Int32Array.from(corners, uv => {
    const key = `${uv[0]},${uv[1]}`;
    const existing = lookup.get(key);
    if (existing !== undefined) return existing;
    const index = direct.length / 2;
    lookup.set(key, index);
    direct.push(...uv);
    return index;
  });
  return node('LayerElementUV', [0], [
    node('Version', [101]), node('Name', ['UVMap']),
    node('MappingInformationType', ['ByPolygonVertex']), node('ReferenceInformationType', ['IndexToDirect']),
    node('UV', [Float64Array.from(direct)]), node('UVIndex', [indices]),
  ]);
}

function layerElement(type: string) {
  return node('LayerElement', [], [node('Type', [type]), node('TypedIndex', [0])]);
}

export function exportFbx(graph: ConstructionGraph, name: string, weld = Boolean(graph.uv)): ArrayBuffer {
  const raw = exportSurfaces(graph);
  const atlas = exportUvAtlas(graph, raw);
  const patchNormals = weld && atlas && new Map([...raw].map(([id, mesh]) => [id, vertexNormals(mesh)]));
  // Corner attributes preserve UV cuts and patch normals without splitting FBX control points.
  const patches = weld ? meshComponents(graph, raw).map(({ mesh, id, origin }) => ({
    id, origin, vertices: mesh.positions, quads: mesh.faces.map(face => face.quad), normal: raw.get(id)!.normal,
    corners: atlas && mesh.faces.flatMap(({ surface, local }) => local.map(i => atlas.uv.get(surface)![i])),
    cornerNormals: patchNormals ? mesh.faces.flatMap(({ surface, local }) => local.map(i => patchNormals.get(surface)![i])) : undefined,
  })) : [...raw].map(([id, mesh]) => ({
    id, ...mesh, corners: atlas && mesh.quads.flatMap(quad => quad.map(i => atlas.uv.get(id)![i])), cornerNormals: undefined,
  }));
  const objects: Node[] = [];
  const connections: Node[] = [];
  for (const mesh of patches) {
    const geometryId = BigInt(objects.length + 100);
    const modelId = geometryId + 1n;
    const label = `Surface ${mesh.id.slice(1)}`;
    const indices = Int32Array.from(mesh.quads.flatMap(([a, b, c, d]) => [a, b, c, -d - 1]));
    const textureLayer = mesh.corners && uvLayer(mesh.corners);
    objects.push(node('Geometry', [geometryId, `${label}\0\x01Geometry`, 'Mesh'], [
      node('GeometryVersion', [124]),
      node('Vertices', [Float64Array.from(mesh.vertices.flatMap(point => sub(point, mesh.origin)))]),
      node('PolygonVertexIndex', [indices]),
      node('LayerElementNormal', [0], [
        node('Version', [101]), node('Name', ['']),
        node('MappingInformationType', [mesh.cornerNormals ? 'ByPolygonVertex' : 'ByVertice']),
        node('ReferenceInformationType', ['Direct']),
        node('Normals', [Float64Array.from((mesh.cornerNormals ?? vertexNormals(mesh)).flat())]),
      ]),
      ...(textureLayer ? [textureLayer] : []),
      node('Layer', [0], [
        node('Version', [100]), layerElement('LayerElementNormal'),
        ...(textureLayer ? [layerElement('LayerElementUV')] : []),
      ]),
    ]));
    objects.push(node('Model', [modelId, `${label}\0\x01Model`, 'Mesh'], [
      node('Version', [232]),
      node('Properties70', [], [node('P', ['Lcl Translation', 'Lcl Translation', '', 'A', ...mesh.origin.map(double)])]),
    ]));
    connections.push(node('C', ['OO', geometryId, modelId]), node('C', ['OO', modelId, 0n]));
  }

  const roots = [
    node('FBXHeaderExtension', [], [
      node('FBXHeaderVersion', [1003]), node('FBXVersion', [version]), node('EncryptionType', [0]),
      node('CreationTimeStamp', [], [
        node('Version', [1000]), node('Year', [1970]), node('Month', [1]), node('Day', [1]),
        node('Hour', [10]), node('Minute', [0]), node('Second', [0]), node('Millisecond', [0]),
      ]),
      node('Creator', ['Surfer3D']),
      node('SceneInfo', ['GlobalInfo\0\x01SceneInfo', 'UserData'], [
        node('Type', ['UserData']), node('Version', [100]),
        node('MetaData', [], [node('Version', [100]), node('Title', [name])]),
        node('Properties70'),
      ]),
    ]),
    node('FileId', [fileId]), node('CreationTime', [creationTime]), node('Creator', ['Surfer3D']),
    node('GlobalSettings', [], [
      node('Version', [1000]),
      node('Properties70', [], [
        setting('UpAxis', 'int', 1), setting('UpAxisSign', 'int', 1),
        setting('FrontAxis', 'int', 2), setting('FrontAxisSign', 'int', 1),
        setting('CoordAxis', 'int', 0), setting('CoordAxisSign', 'int', 1),
        setting('OriginalUpAxis', 'int', 1), setting('OriginalUpAxisSign', 'int', 1),
        setting('UnitScaleFactor', 'double', double(100)), setting('OriginalUnitScaleFactor', 'double', double(100)),
      ]),
    ]),
    node('Documents', [], [node('Count', [1]), node('Document', [1n, name, 'Scene'], [
      node('Properties70', [], [setting('SourceObject', 'object'), setting('ActiveAnimStackName', 'KString', '')]),
      node('RootNode', [0n]),
    ])]),
    node('References'),
    node('Definitions', [], [
      node('Version', [100]), node('Count', [objects.length]),
      ...['Geometry', 'Model'].map(type => node('ObjectType', [type], [node('Count', [patches.length])])),
    ]),
    node('Objects', [], objects),
    node('Connections', [], connections),
    node('Takes', [], [node('Current', [''])]),
  ];

  const writer = new BinaryWriter();
  writer.bytes(encoder.encode('Kaydara FBX Binary  \0\x1a\0'));
  writer.u32(version);
  for (const item of roots) writeNode(writer, item);
  writer.reserve(recordSize);
  writer.bytes(footerStart);
  writer.reserve(4);
  writer.reserve(16 - writer.size % 16);
  writer.u32(version);
  writer.reserve(120);
  writer.bytes(footerEnd);
  return writer.finish();
}

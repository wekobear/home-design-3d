import { leafClusters } from './leafClusters';

const canvas=new OffscreenCanvas(512,512);
const context=canvas.getContext('2d',{willReadFrequently:true});
if(context){
  const batches=leafClusters(context);
  while(!batches.next().done){ /* Worker has no display deadline. */ }
  const image=context.getImageData(0,0,512,512);
  self.postMessage(image,{transfer:[image.data.buffer]});
}else self.postMessage(null);

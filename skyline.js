(() => {
    const city = document.querySelector('#city');
    const routes = document.querySelector('#routes');
    const ground = city.getContext('2d');
    const network = routes.getContext('2d');
    const motion = matchMedia('(prefers-reduced-motion: no-preference)');
    let w, h, nodes, frame;
    const horizon = x => h * (.636 + .41 * (x/w - .5)**2);
    const edges = [[0,1],[1,2],[2,3],[1,4],[4,5],[3,6],[5,6],[6,7],[7,8],[6,9],[2,6],[4,7]];

    function halo(ctx,x,y,r,color) {
        const glow = ctx.createRadialGradient(x,y,0,x,y,r);
        glow.addColorStop(0,color);
        glow.addColorStop(1,'transparent');
        ctx.fillStyle = glow;
        ctx.fillRect(x-r,y-r,2*r,2*r);
    }

    function draw() {
        w = city.clientWidth;
        h = city.clientHeight;
        const scale = Math.min(devicePixelRatio,2);
        for (const ctx of [ground,network]) {
            ctx.canvas.width = w*scale;
            ctx.canvas.height = h*scale;
            ctx.scale(scale,scale);
        }
        let seed = 963;
        const random = () => (seed = seed*16807%2147483647)/2147483647;
        for(let i=0;i<w*.68;i++) {
            ground.fillStyle = 'rgba(222,230,255,'+random()*.6+')';
            ground.fillRect(random()*w,random()*h*.72,1,1);
        }
        // Layer atmospheric light along the curved edge of the city.
        for(let x=0;x<w;x++) {
            const y = horizon(x);
            const sky = ground.createLinearGradient(0,y-112,0,y+95);
            sky.addColorStop(0,'#07080a00');
            sky.addColorStop(.49,'#375d9755');
            sky.addColorStop(.535,'#74acff99');
            sky.addColorStop(.54,'#d4edff');
            sky.addColorStop(.55,'#527cbe');
            sky.addColorStop(.62,'#132035');
            sky.addColorStop(1,'#0a0b0e');
            ground.fillStyle = sky;
            ground.fillRect(x,y-112,1,h);
        }
        nodes = [[.02,.085],[.14,.043],[.28,.098],[.37,.031],[.43,.205],
            [.55,.092],[.67,.045],[.78,.14],[.94,.066],[.99,.185]]
            .map(([x,y])=>[x*w,horizon(x*w)+h*y]);

        // Districts of street lights, with each grid rotated independently.
        ground.globalCompositeOperation = 'lighter';
        const districts = nodes.slice();
        for(let i=0;i<w/8;i++) {
            const x=random()*w;
            districts.push([x,horizon(x)+random()**2*h*.36]);
        }
        for(const [cx,cy] of districts) {
            const angle=random()*Math.PI;
            const size=18+random()*75;
            const depth=(cy-horizon(cx))/h;
            const warm=random()>.27;
            halo(ground,cx,cy,size*.68,warm?'#ffae5419':'#739fff19');
            for(let j=0;j<480;j++) {
                const a=(random()-.5)*size*2, b=Math.round((random()-.5)*24)*size/12;
                const x=cx+a*Math.cos(angle)-b*Math.sin(angle);
                const y=cy+(a*Math.sin(angle)+b*Math.cos(angle))*(.08+depth*1.6);
                if(y<horizon(x)+3) continue;
                ground.globalAlpha=random()**2*Math.exp(-(a*a+b*b)/(size*size));
                ground.fillStyle=warm?'#ffbe75':'#b9d6ff';
                ground.fillRect(x,y,.75+depth*3,.6+depth*2);
            }
        }
        ground.globalAlpha=1;
        ground.globalCompositeOperation='source-over';
        const fade=ground.createLinearGradient(0,h*.81,0,h);
        fade.addColorStop(0,'#07080a00');
        fade.addColorStop(1,'#07080a');
        ground.fillStyle=fade;
        ground.fillRect(0,h*.81,w,h*.19);
        drawRoutes();
    }

    function drawRoutes(active=-1) {
        network.clearRect(0,0,w,h);
        for(const [i,j] of edges) {
            const [x,y]=nodes[i], [u,v]=nodes[j];
            const lit=i===active || j===active;
            network.strokeStyle=lit?'#dfedff':'#88b6ff88';
            network.lineWidth=lit?1.6:.85;
            network.beginPath();
            network.moveTo(x,y);
            network.quadraticCurveTo((x+u)/2,Math.min(y,v)-Math.min(h*.245,(u-x)*.46),u,v);
            network.stroke();
        }
        nodes.forEach(([x,y],i)=>{
            halo(network,x,y,i===active?44:17,'#458bff');
            network.fillStyle='white';
            network.beginPath();
            network.arc(x,y,i===active?4:2.2,0,Math.PI*2);
            network.fill();
        });
    }
    new ResizeObserver(draw).observe(city);
    routes.onpointermove = event => {
        if(!motion.matches || !nodes) return;
        cancelAnimationFrame(frame);
        frame=requestAnimationFrame(()=>{
            const distance=nodes.map(([x,y])=>Math.hypot(x-event.offsetX,y-event.offsetY));
            drawRoutes(distance.indexOf(Math.min(...distance)));
        });
    };
    routes.onpointerleave = () => {
        cancelAnimationFrame(frame);
        drawRoutes();
    };
})();
